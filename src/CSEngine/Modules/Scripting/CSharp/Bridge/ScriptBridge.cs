// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.DI;
using CSEngine.Messaging;
using System;

namespace CSEngine.Bridge
{
	/// <summary>
	/// The C# end of the bridge: proxies to what implements a contract in TypeScript, and the answers to TypeScript's
	/// calls of what implements one in C#.
	/// </summary>
	public sealed class ScriptBridge
	{
		/// <summary>No entity: the game's container on the other side.</summary>
		public const int NoEntity = -1;

		internal readonly MessagePackWriter Request = new();
		private readonly MessagePackWriter _response = new();
		private bool _serving;

		/// <summary>Sends a request to TypeScript and returns the answer (the browser's import, or a test's).</summary>
		public Func<byte[], byte[]> Send { get; set; } = _ => throw new BridgeException( "TypeScript is not connected" );

		/// <summary>
		/// The memory shared with TypeScript (see <see cref="SharedSlots"/>): calls whose messages fit cross through it.
		/// </summary>
		public SharedSlots Slots { get; } = new();

		/// <summary>
		/// Sends the request in an outgoing slot (depth, length) and returns the answer's length in the same slot, or -1
		/// when it didn't fit (then <see cref="TakeTypeScriptOverflow"/> has it). Null: requests go by <see cref="Send"/>.
		/// </summary>
		public Func<int, int, int>? SendSlot { get; set; }

		/// <summary>The answer that didn't fit its slot (after <see cref="SendSlot"/> said -1).</summary>
		public Func<byte[]> TakeTypeScriptOverflow { get; set; } = () => throw new BridgeException( "TypeScript has no answer waiting" );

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
		private Contract? _fastContract;
		private object? _fastTarget;

		/// <summary>What implements a contract (a type) in C# when TypeScript asks: on an entity, else the game's.</summary>
		public Func<Type, int, object?> Resolver { get; set; } = ( _, _ ) => null;

		/// <summary>The TypeScript implementation of a contract (a component of the entity, else the game's binding).</summary>
		public T TypeScript<T>( int entity = NoEntity ) where T : class => (T)TypeScript( typeof( T ), entity );

		public object TypeScript( Type type, int entity = NoEntity )
		{
			Contract contract = Contracts.Of( type );
			return contract.Proxy( new RemoteTarget( this, contract.Name, entity ) );
		}

		/// <summary>Runs a call from TypeScript (a MessagePack request) and answers it.</summary>
		public byte[] Serve( ReadOnlySpan<byte> request ) =>
			// the writer's buffer, not a copy: the caller copies it at once, and reads only the answer at its start
			Answer( request ).GetBuffer();

		/// <summary>
		/// Runs a call from TypeScript whose request is in an incoming slot; the answer goes into the same slot. Returns
		/// its length, or -1 when it didn't fit (then <see cref="TakeOverflow"/> has it).
		/// </summary>
		public int ServeSlot( int depth, int length )
		{
			MessagePackWriter answer = Answer( Slots.Incoming( depth )[ ..length ] );
			ReadOnlySpan<byte> written = answer.WrittenSpan;
			if ( written.Length > SharedSlots.SlotSize )
			{
				_overflow = written.ToArray();
				return -1;
			}
			// the request was read whole before the answer was written: the slot is free for it
			written.CopyTo( Slots.Incoming( depth ) );
			return written.Length;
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
				Contract contract;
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

		internal bool CanCallFast => SendFast is not null && _fastOutgoing < SharedSlots.Depths;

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

		/// <summary>The answer that didn't fit its slot (after <see cref="ServeSlot"/> said -1).</summary>
		public byte[] TakeOverflow()
		{
			byte[] overflow = _overflow ?? throw new BridgeException( "No answer is waiting" );
			_overflow = null;
			return overflow;
		}

		/// <summary>
		/// Sends a request to TypeScript: through an outgoing slot when it fits and TypeScript takes slots, else as a
		/// byte array. The answer, read in place.
		/// </summary>
		internal ReadOnlySpan<byte> Exchange( ReadOnlySpan<byte> request )
		{
			if ( SendSlot is null || request.Length > SharedSlots.SlotSize || _outgoing >= SharedSlots.Depths )
			{
				return Send( request.ToArray() );
			}
			int depth = _outgoing++;
			try
			{
				request.CopyTo( Slots.Outgoing( depth ) );
				int length = SendSlot( depth, request.Length );
				// read before anything else can use the slot: nothing runs between here and the reader
				return length >= 0 ? Slots.Outgoing( depth )[ ..length ] : TakeTypeScriptOverflow();
			}
			finally
			{
				_outgoing--;
			}
		}

		private MessagePackWriter Answer( ReadOnlySpan<byte> request )
		{
			// a nested call (C# calling TypeScript calling C#) answers on its own writer
			MessagePackWriter response = _serving ? new MessagePackWriter() : _response;
			bool outer = !_serving;
			_serving = true;
			try
			{
				MessagePackReader reader = new( request );
				reader.ReadArrayHeader();
				Contract contract = ContractNamed( reader.ReadStringBytes() );
				string name = contract.Name;
				int entity = checked((int)reader.ReadInteger());
				int method = checked((int)reader.ReadInteger());
				reader.ReadArrayHeader();
				object target = Resolver( contract.Type, entity )
					?? throw new BridgeException( $"nothing in C# implements {name}{( entity == NoEntity ? "" : $" on entity {entity}" )} (a component, or a binding in an installer)" );
				response.Reset();
				response.WriteArrayHeader( 2 );
				response.WriteBoolean( true );
				contract.Dispatch( target, method, ref reader, response );
			}
			catch ( Exception error )
			{
				response.Reset();
				response.WriteArrayHeader( 2 );
				response.WriteBoolean( false );
				response.WriteString( error is BridgeException ? error.Message : $"{error.GetType().Name}: {error.Message}" );
			}
			finally
			{
				_serving = !outer;
			}
			return response;
		}

		/// <summary>The contract a request names: the last one asked for again is matched on its bytes (no string made).</summary>
		private Contract ContractNamed( ReadOnlySpan<byte> name )
		{
			if ( _lastName is not null && name.SequenceEqual( _lastName ) )
			{
				return _lastContract!;
			}
			string text = System.Text.Encoding.UTF8.GetString( name );
			Contract contract = Contracts.Find( text ) ?? throw new BridgeException( $"C# doesn't know the contract {text} (is its .contract.cs in the project?)" );
			_lastName = name.ToArray();
			_lastContract = contract;
			return contract;
		}

		private byte[]? _lastName;
		private Contract? _lastContract;
	}

	/// <summary>
	/// Fills a field with the TypeScript implementation of a contract: a TypeScript component of the same entity marked
	/// <c>@Implements</c> it, else what the game's TypeScript container binds to it.
	/// <code>[FromTypeScript] private IRound _round = null!;</code>
	/// </summary>
	public sealed class FromTypeScriptAttribute : InjectAttribute
	{
		public override object? Resolve( Container container, Type type, object target ) =>
			container.Resolve<ScriptBridge>().TypeScript( type, target is Component component ? component.Entity.Id : ScriptBridge.NoEntity );
	}

	public static class BridgeBindings
	{
		/// <summary>
		/// Binds a contract to whatever implements it in the game's TypeScript (a proxy calling it):
		/// <c>builder.Bind&lt;IRound&gt;().FromTypeScript();</c>
		/// </summary>
		public static BindingBuilder<T> FromTypeScript<T>( this BindingBuilder<T> builder ) where T : class =>
			builder.FromFactory( container => container.Resolve<ScriptBridge>().TypeScript<T>() );
	}
}