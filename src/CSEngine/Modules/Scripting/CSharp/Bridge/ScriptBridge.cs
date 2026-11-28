// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.DI;
using System;

namespace CSEngine.Bridge
{
	/// <summary>
	/// The C# end of the bridge: proxies to what implements a contract in TypeScript, and the answers to TypeScript's
	/// calls of what implements one in C#.
	/// </summary>
	public class CSScriptBridge
	{
		/// <summary>No entity: the game's container on the other side.</summary>
		public const int NoEntity = -1;

		/// <summary>
		/// The memory shared with TypeScript (see <see cref="SharedSlots"/>): every call's values cross through it, as typed
		/// areas read and written in place (<see cref="SlotCodec"/>) - no MessagePack.
		/// </summary>
		public SharedSlots Slots { get; } = new CSScriptSharedSlots();

		/// <summary>
		/// Sends the call written in the outgoing slot of a depth (contract, entity, method, arguments) to TypeScript: 1
		/// when it answered (its result in the same slot), 0 when it threw (the error's text there). Null: TypeScript is not
		/// connected.
		/// </summary>
		public Func<int, int>? SendSlot { get; set; }

		private readonly SlotWriter[] _requests = new SlotWriter[ CSScriptSharedSlots.Depths ];
		private readonly SlotWriter[] _answers = new SlotWriter[ CSScriptSharedSlots.Depths ];
		private int _pending = -1;

		/// <summary>
		/// Sends the fast call in an outgoing fast slot (its depth): 1 when it went, 0 when TypeScript threw (then
		/// <see cref="TakeTypeScriptError"/> has why). Null: TypeScript takes no fast calls.
		/// </summary>
		public Func<int, int>? SendFast { get; set; }

		public Func<string> TakeTypeScriptError { get; set; } = () => "TypeScript failed";

		private int _outgoing;
		private byte[]? _overflow;
		private int _fastOutgoing;
		private int _fastPending = -1;
		private string? _error;

		// The last fast call's contract and component: a component called again (hundreds of times a frame) is not
		// looked up again. The lookups use dictionaries keyed by structs, which the WebAssembly AOT compiles as slow
		// shared code: they were most of a call's cost.
		private int _fastId;
		private int _fastEntity;
		private CSBridgeContract? _fastContract;
		private object? _fastTarget;

		/// <summary>What implements a contract (a type) in C# when TypeScript asks: on an entity, else the game's.</summary>
		public Func<Type, int, object?> Resolver { get; set; } = ( _, _ ) => null;

		/// <summary>The TypeScript implementation of a contract (a component of the entity, else the game's binding).</summary>
		public T TypeScript<T>( int entity = NoEntity ) where T : class => (T)TypeScript( typeof( T ), entity );

		public object TypeScript( Type type, int entity = NoEntity )
		{
			CSBridgeContract contract = Contracts.Of( type );
			return contract.Proxy( new CSRemoteTarget( this, contract.Name, entity ) );
		}

		/// <summary>
		/// Runs a call from TypeScript written in the incoming slot of a depth (contract, entity, method, arguments); its
		/// result goes into the same slot. 1, or 0 when it failed (the error's text in the slot).
		/// </summary>
		public int ServeSlot( int depth )
		{
			SlotAreas areas = Slots.Incoming( depth );
			SlotWriter answer = _answers[ depth ] ??= new SlotWriter( areas );
			try
			{
				SlotReader args = new( areas );
				int id = args.Int();
				int entity = args.Int();
				int method = args.Int();
				CSBridgeContract contract = Contracts.Find( id ) ?? throw new BridgeException( $"C# doesn't know the contract {id} (is its .contract.cs in the project?)" );
				object target = Resolver( contract.Type, entity )
					?? throw new BridgeException( $"nothing in C# implements {contract.Name}{( entity == NoEntity ? "" : $" on entity {entity}" )} (a component, or a binding in an installer)" );
				// the arguments are read whole before the result is written over them
				answer.Reset( areas );
				contract.Dispatch( target, method, ref args, answer );
				return 1;
			}
			catch ( Exception error )
			{
				answer.Reset( areas ).String( error is BridgeException ? error.Message : $"{error.GetType().Name}: {error.Message}" );
				return 0;
			}
		}

		/// <summary>
		/// Runs a fast call from TypeScript (numbers in an incoming fast slot: contract, entity, method, count,
		/// arguments); its result goes where the contract was. 1, or 0 when it failed (then <see cref="TakeError"/>).
		/// </summary>
		public int ServeFast( int depth )
		{
			Span<double> slot = Slots.FastIncoming( depth );
			try
			{
				int id = (int)slot[ 0 ];
				int entity = (int)slot[ 1 ];
				int method = (int)slot[ 2 ];
				int count = (int)slot[ 3 ];
				CSBridgeContract contract;
				object target;
				if ( _fastContract is not null && id == _fastId && entity == _fastEntity )
				{
					contract = _fastContract;
					target = _fastTarget!;
				}
				else
				{
					contract = Contracts.Find( id ) ?? throw new BridgeException( $"C# doesn't know the contract {id} (is its .contract.cs in the project?)" );
					target = Resolver( contract.Type, entity )
						?? throw new BridgeException( $"nothing in C# implements {contract.Name}{( entity == NoEntity ? "" : $" on entity {entity}" )} (a component, or a binding in an installer)" );
					// a component is kept until components come or go (Forget); what a container gives is asked each time
					if ( target is Component )
					{
						(_fastId, _fastEntity, _fastContract, _fastTarget) = (id, entity, contract, target);
					}
				}
				if ( contract.Fast is null || !contract.Fast( target, method, slot.Slice( 4, count ), out double result ) )
				{
					throw new BridgeException( $"{contract.Name} method {method} takes no fast call" );
				}
				slot[ 0 ] = result;
				return 1;
			}
			catch ( Exception error )
			{
				_error = error is BridgeException ? error.Message : $"{error.GetType().Name}: {error.Message}";
				return 0;
			}
		}

		/// <summary>Components came or went: the component the last fast call found is looked up again.</summary>
		public void Forget()
		{
			_fastContract = null;
			_fastTarget = null;
		}

		/// <summary>Why the last fast call from TypeScript failed (after <see cref="ServeFast"/> said 0).</summary>
		public string TakeError()
		{
			string error = _error ?? "No error is waiting";
			_error = null;
			return error;
		}

		internal bool CanCallFast => SendFast is not null && _fastOutgoing < CSScriptSharedSlots.Depths;

		/// <summary>Claims the next outgoing fast slot and writes the call's head; returns where the arguments go.</summary>
		internal Span<double> BeginFast( int contract, int entity, int method, int count )
		{
			Span<double> slot = Slots.FastOutgoing( _fastOutgoing );
			_fastPending = _fastOutgoing;
			slot[ 0 ] = contract;
			slot[ 1 ] = entity;
			slot[ 2 ] = method;
			slot[ 3 ] = count;
			return slot.Slice( 4, count );
		}

		/// <summary>Sends the call begun by <see cref="BeginFast"/>; returns its result.</summary>
		internal double CallFast( string contract )
		{
			int depth = _fastPending;
			_fastPending = -1;
			_fastOutgoing = depth + 1;
			try
			{
				if ( SendFast!( depth ) == 0 )
				{
					throw new BridgeException( $"TypeScript {contract}: {TakeTypeScriptError()}" );
				}
				return Slots.FastOutgoing( depth )[ 0 ];
			}
			finally
			{
				_fastOutgoing = depth;
			}
		}

		/// <summary>Starts a call to TypeScript in the next outgoing slot: returns the writer for its arguments.</summary>
		internal SlotWriter Begin( int contract, int entity, int method )
		{
			int depth = _pending + 1;
			if ( SendSlot is null )
			{
				throw new BridgeException( "TypeScript is not connected" );
			}
			if ( depth >= CSScriptSharedSlots.Depths )
			{
				throw new BridgeException( $"calls to TypeScript nested deeper than {CSScriptSharedSlots.Depths}" );
			}
			SlotWriter writer = ( _requests[ depth ] ??= new SlotWriter( Slots.Outgoing( depth ) ) ).Reset( Slots.Outgoing( depth ) );
			writer.Number( contract );
			writer.Number( entity );
			writer.Number( method );
			_pending = depth;
			return writer;
		}

		/// <summary>Sends the call begun by <see cref="Begin"/>; returns the reader of its result (read it at once).</summary>
		internal SlotReader Call( string contract )
		{
			int depth = _pending;
			try
			{
				int status = SendSlot!( depth );
				SlotReader result = new( Slots.Outgoing( depth ) );
				if ( status == 0 )
				{
					throw new BridgeException( $"TypeScript {contract}: {result.String()}" );
				}
				return result;
			}
			finally
			{
				_pending = depth - 1;
			}
		}

		/// <summary>
		/// Two bridges in one process back to back (tests, tools): what <paramref name="caller"/> sends, <paramref
		/// name="served"/> runs - the slot's areas copied across, as both runtimes would share them.
		/// </summary>
		public static void Connect( CSScriptBridge caller, CSScriptBridge served )
		{
			int depth = 0;
			caller.SendSlot = slot =>
			{
				CSScriptSharedSlots.Copy( caller.Slots.Outgoing( slot ), served.Slots.Incoming( depth ) );
				int status = served.ServeSlot( depth++ );
				depth--;
				CSScriptSharedSlots.Copy( served.Slots.Incoming( depth ), caller.Slots.Outgoing( slot ) );
				return status;
			};
		}
	}

	/// <summary>Legacy construction name for <see cref="CSScriptBridge"/>.</summary>
	[Obsolete( "Use CSScriptBridge." )]
	public sealed class ScriptBridge : CSScriptBridge
	{
	}

	/// <summary>
	/// Fills a field with the TypeScript implementation of a contract: a TypeScript component of the same entity marked
	/// <c>@Implements</c> it, else what the game's TypeScript container binds to it.
	/// <code>[FromTypeScript] private IRound _round = null!;</code>
	/// </summary>
	public sealed class FromTypeScriptAttribute : InjectAttribute
	{
		public override object? Resolve( Container container, Type type, object target ) =>
			container.Resolve<CSScriptBridge>().TypeScript( type, target is Component component ? component.Entity.Id : CSScriptBridge.NoEntity );
	}

	public static class BridgeBindings
	{
		/// <summary>
		/// Binds a contract to whatever implements it in the game's TypeScript (a proxy calling it):
		/// <c>builder.Bind&lt;IRound&gt;().FromTypeScript();</c>
		/// </summary>
		public static BindingBuilder<T> FromTypeScript<T>( this BindingBuilder<T> builder ) where T : class =>
			builder.FromFactory( container => container.Resolve<CSScriptBridge>().TypeScript<T>() );
	}
}