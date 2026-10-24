// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System;

namespace CSEngine.Bridge
{
	/// <summary>
	/// Memory the bridge shares with TypeScript: pinned (it never moves), so TypeScript writes a request straight into
	/// it and the call carries only its length - no array is copied or made on either side. One slot per depth of
	/// nesting each way: TypeScript's calls into C# use the incoming slots, C#'s calls into TypeScript the outgoing ones.
	/// A message larger than a slot takes the byte array way instead.
	/// </summary>
	public sealed class SharedSlots
	{
		public const int SlotSize = 64 * 1024;

		/// <summary>Slots each way: calls nested deeper than this take the byte array way.</summary>
		public const int Depths = 8;

		/// <summary>
		/// Numbers a fast call takes: contract, entity, method, argument count, then up to <see cref="FastArguments"/>
		/// arguments; the answer goes where the contract was.
		/// </summary>
		public const int FastLength = 16;

		public const int FastArguments = FastLength - 4;

		private readonly byte[] _memory = GC.AllocateArray<byte>( SlotSize * Depths * 2, pinned: true );

		/// <summary>
		/// The fast calls' numbers (a contract's methods that take and give only numbers and booleans): no MessagePack at
		/// all, both sides read and write doubles in place. Same depths, same two ways as the byte slots.
		/// </summary>
		private readonly double[] _fast = GC.AllocateArray<double>( FastLength * Depths * 2, pinned: true );

		/// <summary>Where the slots start in the runtime's memory (TypeScript sees it in the WebAssembly heap).</summary>
		public unsafe nint Address
		{
			get
			{
				fixed ( byte* start = _memory )
				{
					return (nint)start;
				}
			}
		}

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
		public Span<byte> Incoming( int depth ) => _memory.AsSpan( depth * SlotSize, SlotSize );

		/// <summary>The slot of a call to TypeScript at this depth (request out, answer in).</summary>
		public Span<byte> Outgoing( int depth ) => _memory.AsSpan( ( Depths + depth ) * SlotSize, SlotSize );
	}
}