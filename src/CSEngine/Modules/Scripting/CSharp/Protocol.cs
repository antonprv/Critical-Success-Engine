// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Bridge;
using CSEngine.Messaging;
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Numerics;

namespace CSEngine
{
	// The protocol between the TypeScript runtime (Core/Source/Engine/Scripting/ScriptProtocol.ts) and ScriptHost: one
	// call per phase through the phase slot both runtimes share (Bridge/SlotCodec.cs: numbers, string units and bytes,
	// each area with its own cursor), commands in, results out in the same slot. No MessagePack. Both sides must change
	// together.
	//
	// Commands: their count, then each its kind and fields:
	//   0 Create      component, entity, entityName, className, fields (SlotValues)
	//   1 Lifecycle   component, Lifecycle                                 Awake / Start
	//   2 Hook        Hook, dt                                             run a hook on every enabled component
	//   3 Event       component, OverlapEvent, otherEntity, otherName      collision / trigger
	//   4 Enabled     component, enabled                                   OnEnable / OnDisable
	//   5 Destroy     component                                            OnDestroy
	//   6 Transforms  count, (entity, px, py, pz, qx, qy, qz, qw)*
	//   7 Stream      a DataStream batch from TypeScript (bytes)
	//   8 Input       down (count, strings), justPressed (count, strings), values (count, action and value), moveX, moveY
	//   9 Time        elapsed, frameCount, physicsStepCount
	// Results, each a count and its items: transforms (8 numbers), stream batches (bytes), toasts, hud (key, text),
	// logs (level, text), destroyed entities, errors (component, message).

	internal enum Command
	{
		Create,
		Lifecycle,
		Hook,
		Event,
		Enabled,
		Destroy,
		Transforms,
		Stream,
		Input,
		Time,
	}

	public enum Lifecycle
	{
		Awake,
		Start,
	}

	public enum Hook
	{
		InputUpdate,
		Update,
		UIUpdate,
		PhysicsUpdate,
	}

	public enum OverlapEvent
	{
		TriggerEnter,
		TriggerExit,
		CollisionEnter,
		CollisionExit,
	}

	/// <summary>Numbers per transform record: entity, position (3), rotation (4).</summary>
	internal static class TransformRecord
	{
		public const int Stride = 8;
	}

	/// <summary>
	/// Values without a schema (a component's fields from a scene manifest) in a slot: a kind number, then the value - a
	/// number, a boolean, a string, bytes, an array (count, items) or a map (count, key and value). The values a
	/// <c>MessageMapper</c> takes: double, bool, string, byte[], List, Dictionary.
	/// </summary>
	public static class SlotValues
	{
		private const int Null = 0, Number = 1, Boolean = 2, Text = 3, Bytes = 4, Array = 5, Map = 6;

		public static void Write( SlotWriter writer, object? value )
		{
			switch ( value )
			{
			case null:
				writer.Number( Null );
				break;
			case bool flag:
				writer.Number( Boolean );
				writer.Bool( flag );
				break;
			case string text:
				writer.Number( Text );
				writer.String( text );
				break;
			case byte[] bytes:
				writer.Number( Bytes );
				writer.Blob( bytes );
				break;
			case IDictionary map:
				writer.Number( Map );
				writer.Number( map.Count );
				foreach ( DictionaryEntry entry in map )
				{
					writer.String( (string)entry.Key );
					Write( writer, entry.Value );
				}
				break;
			case IEnumerable items:
				List<object?> list = new();
				foreach ( object? item in items )
				{
					list.Add( item );
				}
				writer.Number( Array );
				writer.Number( list.Count );
				foreach ( object? item in list )
				{
					Write( writer, item );
				}
				break;
			default:
				writer.Number( Number );
				writer.Number( Convert.ToDouble( value, CultureInfo.InvariantCulture ) );
				break;
			}
		}

		public static object? Read( ref SlotReader reader )
		{
			switch ( reader.Int() )
			{
			case Number:
				return reader.Number();
			case Boolean:
				return reader.Bool();
			case Text:
				return reader.String();
			case Bytes:
				return reader.Blob();
			case Array:
				List<object?> items = new();
				for ( int count = reader.Int(); count > 0; count-- )
				{
					items.Add( Read( ref reader ) );
				}
				return items;
			case Map:
				Dictionary<string, object?> map = new();
				for ( int count = reader.Int(); count > 0; count-- )
				{
					string key = reader.String();
					map[ key ] = Read( ref reader );
				}
				return map;
			default:
				return null;
			}
		}
	}

	/// <summary>Writes a command batch (what the TypeScript runtime sends; tests and tools use it too).</summary>
	public sealed class CommandWriter
	{
		private readonly SlotWriter _writer = new( new SlotAreas() );
		private int _count;

		public CommandWriter()
		{
			_writer.Number( 0 );
		}

		public CommandWriter Create( int component, int entity, string entityName, string className, IDictionary<string, object?>? fields )
		{
			Begin( Command.Create );
			_writer.Number( component );
			_writer.Number( entity );
			_writer.String( entityName );
			_writer.String( className );
			SlotValues.Write( _writer, fields );
			return this;
		}

		public CommandWriter Lifecycle( int component, Lifecycle kind )
		{
			Begin( Command.Lifecycle );
			_writer.Number( component );
			_writer.Number( (int)kind );
			return this;
		}

		public CommandWriter Hook( Hook hook, float dt )
		{
			Begin( Command.Hook );
			_writer.Number( (int)hook );
			_writer.Number( dt );
			return this;
		}

		public CommandWriter Event( int component, OverlapEvent kind, int other, string otherName )
		{
			Begin( Command.Event );
			_writer.Number( component );
			_writer.Number( (int)kind );
			_writer.Number( other );
			_writer.String( otherName );
			return this;
		}

		public CommandWriter Enabled( int component, bool enabled )
		{
			Begin( Command.Enabled );
			_writer.Number( component );
			_writer.Bool( enabled );
			return this;
		}

		public CommandWriter Destroy( int component )
		{
			Begin( Command.Destroy );
			_writer.Number( component );
			return this;
		}

		public CommandWriter Transforms( params (int Entity, Vector3 Position, Quaternion Rotation)[] transforms )
		{
			Begin( Command.Transforms );
			_writer.Number( transforms.Length );
			foreach ( (int entity, Vector3 position, Quaternion rotation) in transforms )
			{
				_writer.Number( entity );
				_writer.Vector3( position );
				_writer.Quaternion( rotation );
			}
			return this;
		}

		public CommandWriter Stream( byte[] batch )
		{
			Begin( Command.Stream );
			_writer.Blob( batch );
			return this;
		}

		public CommandWriter Input( string[] down, string[] justPressed, Dictionary<string, double> values, double moveX, double moveY )
		{
			Begin( Command.Input );
			Strings( down );
			Strings( justPressed );
			_writer.Number( values.Count );
			foreach ( KeyValuePair<string, double> entry in values )
			{
				_writer.String( entry.Key );
				_writer.Number( entry.Value );
			}
			_writer.Number( moveX );
			_writer.Number( moveY );
			return this;
		}

		public CommandWriter Time( double elapsed, long frameCount, long physicsStepCount )
		{
			Begin( Command.Time );
			_writer.Number( elapsed );
			_writer.Number( frameCount );
			_writer.Number( physicsStepCount );
			return this;
		}

		/// <summary>The batch, in areas of its own (its command count first).</summary>
		public SlotAreas ToAreas()
		{
			_writer.Areas.Numbers[ 0 ] = _count;
			return _writer.Areas;
		}

		private void Begin( Command command )
		{
			_writer.Number( (int)command );
			_count++;
		}

		private void Strings( string[] items )
		{
			_writer.Number( items.Length );
			foreach ( string item in items )
			{
				_writer.String( item );
			}
		}
	}

	/// <summary>What a phase gave back: written by the host, read by the TypeScript runtime (and by tests).</summary>
	public sealed class ScriptResults
	{
		public List<(int Entity, Vector3 Position, Quaternion Rotation)> Transforms { get; } = new();
		public List<byte[]> StreamBatches { get; } = new();
		public List<string> Toasts { get; } = new();
		public Dictionary<string, string> Hud { get; } = new();
		public List<(LogLevel Level, string Text)> Logs { get; } = new();
		public List<int> DestroyedEntities { get; } = new();
		public List<(int Component, string Message)> Errors { get; } = new();

		/// <summary>Nothing to send (a fast hook run needs no results then).</summary>
		public bool IsEmpty => Transforms.Count == 0 && StreamBatches.Count == 0 && Toasts.Count == 0 && Hud.Count == 0
			&& Logs.Count == 0 && DestroyedEntities.Count == 0 && Errors.Count == 0;

		internal void Clear()
		{
			Transforms.Clear();
			StreamBatches.Clear();
			Toasts.Clear();
			Hud.Clear();
			Logs.Clear();
			DestroyedEntities.Clear();
			Errors.Clear();
		}

		/// <summary>Writes the results into a slot's areas (from their start).</summary>
		internal void Write( SlotWriter writer )
		{
			writer.Number( Transforms.Count );
			foreach ( (int entity, Vector3 position, Quaternion rotation) in Transforms )
			{
				writer.Number( entity );
				writer.Vector3( position );
				writer.Quaternion( rotation );
			}
			writer.Number( StreamBatches.Count );
			foreach ( byte[] batch in StreamBatches )
			{
				writer.Blob( batch );
			}
			writer.Number( Toasts.Count );
			foreach ( string toast in Toasts )
			{
				writer.String( toast );
			}
			writer.Number( Hud.Count );
			foreach ( KeyValuePair<string, string> line in Hud )
			{
				writer.String( line.Key );
				writer.String( line.Value );
			}
			writer.Number( Logs.Count );
			foreach ( (LogLevel level, string text) in Logs )
			{
				writer.Number( (int)level );
				writer.String( text );
			}
			writer.Number( DestroyedEntities.Count );
			foreach ( int entity in DestroyedEntities )
			{
				writer.Number( entity );
			}
			writer.Number( Errors.Count );
			foreach ( (int component, string message) in Errors )
			{
				writer.Number( component );
				writer.String( message );
			}
		}

		public static ScriptResults Read( SlotAreas areas )
		{
			SlotReader reader = new( areas );
			ScriptResults results = new();
			for ( int count = reader.Int(); count > 0; count-- )
			{
				results.Transforms.Add( (reader.Int(), reader.Vector3(), reader.Quaternion()) );
			}
			for ( int count = reader.Int(); count > 0; count-- )
			{
				results.StreamBatches.Add( reader.Blob() );
			}
			for ( int count = reader.Int(); count > 0; count-- )
			{
				results.Toasts.Add( reader.String() );
			}
			for ( int count = reader.Int(); count > 0; count-- )
			{
				string key = reader.String();
				results.Hud[ key ] = reader.String();
			}
			for ( int count = reader.Int(); count > 0; count-- )
			{
				LogLevel level = (LogLevel)reader.Int();
				results.Logs.Add( (level, reader.String()) );
			}
			for ( int count = reader.Int(); count > 0; count-- )
			{
				results.DestroyedEntities.Add( reader.Int() );
			}
			for ( int count = reader.Int(); count > 0; count-- )
			{
				int component = reader.Int();
				results.Errors.Add( (component, reader.String()) );
			}
			return results;
		}
	}
}