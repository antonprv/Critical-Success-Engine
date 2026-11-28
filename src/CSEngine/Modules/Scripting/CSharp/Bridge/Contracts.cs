// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// C# and TypeScript calling each other through contracts, declared once in .contract files (the engine's contract
// compiler writes the C# side next to them and registers each contract here when the game's assembly loads). A call is
// written in place into memory both runtimes share (SharedSlots, SlotCodec): the contract's number, the entity, the
// method, the arguments in order; the answer goes into the same place. Both runtimes share one thread, so it is a plain
// synchronous call either way. The TypeScript side: Modules/Scripting/Source/Bridge.ts.

using System;
using System.Collections.Generic;
using System.Numerics;

namespace CSEngine.Bridge
{
	/// <summary>Runs a call from the other side on an implementation: reads the arguments, writes the result.</summary>
	public delegate void Dispatcher<in TContract>( TContract target, int method, ref SlotReader args, SlotWriter result );

	/// <summary>
	/// Runs a fast call from the other side (a method taking and giving only numbers and booleans): the arguments as
	/// doubles in place, the result as one. False: the method takes no fast call.
	/// </summary>
	public delegate bool FastDispatcher<in TContract>( TContract target, int method, ReadOnlySpan<double> args, out double result );

	/// <summary>A failed call across: the other side's error, or a contract nothing implements.</summary>
	public sealed class BridgeException : Exception
	{
		public BridgeException( string message ) : base( message )
		{
		}
	}

	/// <summary>The contracts both languages know (each registered by its generated code).</summary>
	public static class Contracts
	{
		private static readonly Dictionary<string, CSBridgeContract> _byName = new();
		private static readonly Dictionary<Type, CSBridgeContract> _byType = new();
		private static readonly Dictionary<int, CSBridgeContract> _byId = new();

		/// <summary>
		/// Registers a contract: its name, how to call the other side, how to run the other side's calls (and its fast
		/// ones, when it has methods of numbers alone).
		/// </summary>
		public static void Register<TContract>( string name, Func<RemoteTarget, TContract> proxy, Dispatcher<TContract> dispatch, FastDispatcher<TContract>? fast = null ) where TContract : class
		{
			FBridgeFastDispatch? fastObject = fast is null
				? null
				: ( object target, int method, ReadOnlySpan<double> args, out double result ) => fast( (TContract)target, method, args, out result );
			CSBridgeContract contract = new( name, typeof( TContract ), target => proxy( target ),
				( object target, int method, ref SlotReader args, SlotWriter result ) => dispatch( (TContract)target, method, ref args, result ),
				fastObject );
			if ( _byId.TryGetValue( contract.Id, out CSBridgeContract? same ) && same.Name != name )
			{
				throw new BridgeException( $"The contracts {same.Name} and {name} have the same id: rename one" );
			}
			_byName[ name ] = contract;
			_byType[ typeof( TContract ) ] = contract;
			_byId[ contract.Id ] = contract;
		}

		internal static CSBridgeContract? Find( string name ) => _byName.GetValueOrDefault( name );

		internal static CSBridgeContract? Find( int id ) => _byId.GetValueOrDefault( id );

		/// <summary>
		/// A contract's number in a fast call: FNV-1a over its name's UTF-16 units, the same in TypeScript (Bridge.ts
		/// ContractId).
		/// </summary>
		public static int IdOf( string name )
		{
			uint hash = 2166136261;
			foreach ( char unit in name )
			{
				hash = unchecked(( hash ^ unit ) * 16777619);
			}
			return unchecked((int)hash);
		}

		internal static CSBridgeContract Of( Type type ) =>
			_byType.GetValueOrDefault( type )
			?? throw new BridgeException( $"{type.Name} is not a contract both languages know: declare it in a .contract file" );
	}

	internal delegate void FBridgeDispatch(
		object target, int method, ref SlotReader args, SlotWriter result );

	internal delegate bool FBridgeFastDispatch(
		object target, int method, ReadOnlySpan<double> args, out double result );

	internal sealed class CSBridgeContract
	{
		public CSBridgeContract( string name, Type type, Func<RemoteTarget, object> proxy, FBridgeDispatch dispatch, FBridgeFastDispatch? fast )
		{
			Name = name;
			Id = Contracts.IdOf( name );
			Type = type;
			Proxy = proxy;
			Dispatch = dispatch;
			Fast = fast;
		}

		public string Name { get; }

		public int Id { get; }

		public FBridgeFastDispatch? Fast { get; }

		public Type Type { get; }

		public Func<RemoteTarget, object> Proxy { get; }

		public FBridgeDispatch Dispatch { get; }
	}

	/// <summary>What a generated proxy calls through: a contract on the TypeScript side (of an entity, or the game's).</summary>
	public class RemoteTarget
	{
		private readonly CSScriptBridge _bridge;
		private readonly string _contract;
		private readonly int _id;
		private readonly int _entity;

		internal RemoteTarget( CSScriptBridge bridge, string contract, int entity )
		{
			_bridge = bridge;
			_contract = contract;
			_id = Contracts.IdOf( contract );
			_entity = entity;
		}

		/// <summary>Whether a fast call can go now (TypeScript takes them, and a depth is free).</summary>
		public bool Fast => _bridge.CanCallFast;

		/// <summary>Starts a fast call: returns where its <paramref name="count"/> arguments go (as doubles).</summary>
		public Span<double> BeginFast( int method, int count ) => _bridge.BeginFast( _id, _entity, method, count );

		/// <summary>Sends the fast call; returns its result or throws the other side's error.</summary>
		public double CallFast() => _bridge.CallFast( _contract );

		/// <summary>Starts a call: returns the writer for its arguments.</summary>
		public SlotWriter Begin( int method ) => _bridge.Begin( _id, _entity, method );

		/// <summary>Sends the call; returns the reader of its result, or throws the other side's error.</summary>
		public SlotReader Call() => _bridge.Call( _contract );
	}

	/// <summary>The remote contract target constructed by the scripting bridge.</summary>
	public sealed class CSRemoteTarget : RemoteTarget
	{
		internal CSRemoteTarget( CSScriptBridge bridge, string contract, int entity )
			: base( bridge, contract, entity )
		{
		}
	}

	/// <summary>Helpers of the generated code: how values cross.</summary>
	public static class Wire
	{
		public delegate TValue Reader<out TValue>( ref SlotReader reader );

		/// <summary>An array: its count, then its items.</summary>
		public static TValue[] ReadArray<TValue>( ref SlotReader reader, Reader<TValue> read )
		{
			TValue[] items = new TValue[ reader.Int() ];
			for ( int i = 0; i < items.Length; i++ )
			{
				items[ i ] = read( ref reader );
			}
			return items;
		}
	}
}