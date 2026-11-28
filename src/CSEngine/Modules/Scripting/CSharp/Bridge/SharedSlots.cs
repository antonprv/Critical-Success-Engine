// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System;

namespace CSEngine.Bridge
{
	/// <summary>
	/// Memory the bridge shares with TypeScript: pinned (it never moves), so TypeScript writes a call straight into it
	/// and reads the answer in place - nothing is encoded, copied or made on either side. One slot per depth of nesting
	/// each way (TypeScript's calls into C# use the incoming slots, C#'s calls into TypeScript the outgoing ones); a slot
	/// is three typed areas (<see cref="SlotAreas"/>: numbers, string units, bytes) that grow when a call needs more.
	/// </summary>
	public class SharedSlots
	{
		/// <summary>Slots each way: calls nested deeper than this fail.</summary>
		public const int Depths = 8;

		/// <summary>
		/// Numbers a fast call takes: contract, entity, method, argument count, then up to <see cref="FastArguments"/>
		/// arguments; the answer goes where the contract was.
		/// </summary>
		public const int FastLength = 16;

		public const int FastArguments = FastLength - 4;

		private readonly SlotAreas[] _incoming = AreasInternal();
		private readonly SlotAreas[] _outgoing = AreasInternal();

		/// <summary>Way of <see cref="Phase"/> in <see cref="Slot"/>.</summary>
		public const int PhaseWay = 2;

		/// <summary>A phase's commands in, its results out (ScriptHost.Run, Protocol.cs); phases never nest.</summary>
		public SlotAreas Phase { get; } = new( 1024, 4096, 4096, pinned: true );

		private static SlotAreas[] AreasInternal()
		{
			SlotAreas[] areas = new SlotAreas[ Depths ];
			for ( int i = 0; i < Depths; i++ )
			{
				areas[ i ] = new SlotAreas( 256, 1024, 1024, pinned: true );
			}
			return areas;
		}

		/// <summary>
		/// The fast calls' numbers (a contract's methods that take and give only numbers and booleans): no MessagePack at
		/// all, both sides read and write doubles in place. Same depths, same two ways as the slots.
		/// </summary>
		private readonly double[] _fast = GC.AllocateArray<double>( FastLength * Depths * 2, pinned: true );

		/// <summary>Doubles a pose takes in <see cref="Poses"/>: entity, position (3), rotation (4).</summary>
		public const int PoseStride = 8;

		/// <summary>
		/// The entities' poses of a fast hook run (ScriptHost.RunHookFast): TypeScript writes them in, C# writes the ones
		/// that changed back - no MessagePack. Grows (a new pinned array: TypeScript asks its address again).
		/// </summary>
		public double[] Poses { get; private set; } = GC.AllocateArray<double>( 64 * PoseStride, pinned: true );

		/// <summary>Poses <see cref="Poses"/> holds.</summary>
		public int PoseCapacity => Poses.Length / PoseStride;

		public unsafe nint PosesAddress
		{
			get
			{
				fixed ( double* start = Poses )
				{
					return (nint)start;
				}
			}
		}

		/// <summary>
		/// The numbers of a fast hook run (ScriptHost.RunHookFast), written by TypeScript before the call: hook, dt,
		/// elapsed, frame count, physics step count, pose count. A call with numbers marshals each one (an object per
		/// number on the JavaScript side); a call without them, none.
		/// </summary>
		public readonly double[] HookArgs = GC.AllocateArray<double>( 8, pinned: true );

		public unsafe nint HookArgsAddress
		{
			get
			{
				fixed ( double* start = HookArgs )
				{
					return (nint)start;
				}
			}
		}

		/// <summary>Room for at least <paramref name="count"/> poses (what was there is kept).</summary>
		public void GrowPoses( int count )
		{
			if ( count <= PoseCapacity )
			{
				return;
			}
			double[] grown = GC.AllocateArray<double>( Math.Max( count, PoseCapacity * 2 ) * PoseStride, pinned: true );
			Poses.CopyTo( grown, 0 );
			Poses = grown;
		}

		/// <summary>Where the fast calls' numbers start in the runtime's memory (8-byte aligned).</summary>
		public unsafe nint FastAddress
		{
			get
			{
				fixed ( double* start = _fast )
				{
					return (nint)start;
				}
			}
		}

		/// <summary>The numbers of a fast call from TypeScript at this depth.</summary>
		public Span<double> FastIncoming( int depth ) => _fast.AsSpan( depth * FastLength, FastLength );

		/// <summary>The numbers of a fast call to TypeScript at this depth.</summary>
		public Span<double> FastOutgoing( int depth ) => _fast.AsSpan( ( Depths + depth ) * FastLength, FastLength );

		/// <summary>The slot of a call from TypeScript at this depth (request in, answer out).</summary>
		public SlotAreas Incoming( int depth ) => _incoming[ depth ];

		/// <summary>The slot of a call to TypeScript at this depth (request out, answer in).</summary>
		public SlotAreas Outgoing( int depth ) => _outgoing[ depth ];

		/// <summary>A slot's areas (way 0: incoming, 1: outgoing, 2: the phase slot), as TypeScript asks for them.</summary>
		public SlotAreas Slot( int way, int depth ) => way == 0 ? _incoming[ depth ] : way == 1 ? _outgoing[ depth ] : Phase;

		/// <summary>Where an area of a slot is in the runtime's memory (kind 0: numbers, 1: string units, 2: bytes).</summary>
		public unsafe nint AreaAddress( int way, int depth, int kind )
		{
			SlotAreas areas = Slot( way, depth );
			switch ( kind )
			{
			case 0:
				fixed ( double* start = areas.Numbers )
				{
					return (nint)start;
				}
			case 1:
				fixed ( char* start = areas.Chars )
				{
					return (nint)start;
				}
			default:
				fixed ( byte* start = areas.Bytes )
				{
					return (nint)start;
				}
			}
		}

		/// <summary>How many items an area of a slot holds.</summary>
		public int AreaLength( int way, int depth, int kind )
		{
			SlotAreas areas = Slot( way, depth );
			return kind == 0 ? areas.Numbers.Length : kind == 1 ? areas.Chars.Length : areas.Bytes.Length;
		}

		/// <summary>Room for at least <paramref name="count"/> items in an area of a slot (what is there stays).</summary>
		public void GrowArea( int way, int depth, int kind, int count )
		{
			SlotAreas areas = Slot( way, depth );
			switch ( kind )
			{
			case 0:
				areas.GrowNumbers( count );
				break;
			case 1:
				areas.GrowChars( count );
				break;
			default:
				areas.GrowBytes( count );
				break;
			}
		}

		/// <summary>One slot's areas into another's, whole (two bridges in one process, as the runtimes share them).</summary>
		public static void Copy( SlotAreas from, SlotAreas to )
		{
			to.GrowNumbers( from.Numbers.Length );
			to.GrowChars( from.Chars.Length );
			to.GrowBytes( from.Bytes.Length );
			from.Numbers.CopyTo( to.Numbers, 0 );
			from.Chars.CopyTo( to.Chars, 0 );
			from.Bytes.CopyTo( to.Bytes, 0 );
		}
	}

	/// <summary>The shared memory slots used by the scripting bridge.</summary>
	public sealed class CSScriptSharedSlots : SharedSlots
	{
	}
}