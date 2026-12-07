// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Bridge;
using CSEngine.Messaging;
using System;
using System.Collections.Generic;
using System.Numerics;

namespace CSEngine
{
	// The protocol between the TypeScript runtime (Core/Source/Engine/Scripting/ScriptProtocol.ts) and ScriptHost: one
	// call per phase through the phase slot both runtimes share (Bridge/SlotCodec.cs: numbers, string units and bytes,
	// each area with its own cursor), commands in, results out in the same slot. No MessagePack. Both sides must change
	// together.
	//
	// Commands: their count, then each its kind and fields:
	//   0 Create      component, entity, entityName, className, fields (MessageMapper.WriteValue)
	//   1 Lifecycle   component, Lifecycle                                 Awake / Start
	//   2 Hook        Hook, dt                                             run a hook on every enabled component
	//   3 Event       component, OverlapEvent, otherEntity, otherName      collision / trigger
	//   4 Enabled     component, enabled                                   OnEnable / OnDisable
	//   5 Destroy     component                                            OnDestroy
	//   6 Transforms  count, (entity, px, py, pz, qx, qy, qz, qw)*
	//   7 Stream      a DataStream batch from TypeScript, embedded (SlotWriter.Append: three lengths, then its areas)
	//   8 Input       down (count, strings), justPressed (count, strings), values (count, action and value), moveX, moveY
	//   9 Time        elapsed, frameCount, physicsStepCount
	// Results, each a count and its items: transforms (8 numbers), stream batches (embedded), toasts, hud (key, text),
	// logs (level, text), destroyed entities, errors (component, message).

	internal enum EScriptCommand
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

	public enum EScriptLifecycle
	{
		Awake = 0,
		Start = 1,
	}

	public enum Lifecycle
	{
		Awake = (int)EScriptLifecycle.Awake,
		Start = (int)EScriptLifecycle.Start,
	}

	public enum EScriptHook
	{
		InputUpdate = 0,
		Update = 1,
		UIUpdate = 2,
		PhysicsUpdate = 3,
	}

	public enum Hook
	{
		InputUpdate = (int)EScriptHook.InputUpdate,
		Update = (int)EScriptHook.Update,
		UIUpdate = (int)EScriptHook.UIUpdate,
		PhysicsUpdate = (int)EScriptHook.PhysicsUpdate,
	}

	public enum EScriptOverlapEvent
	{
		TriggerEnter = 0,
		TriggerExit = 1,
		CollisionEnter = 2,
		CollisionExit = 3,
	}

	public enum OverlapEvent
	{
		TriggerEnter = (int)EScriptOverlapEvent.TriggerEnter,
		TriggerExit = (int)EScriptOverlapEvent.TriggerExit,
		CollisionEnter = (int)EScriptOverlapEvent.CollisionEnter,
		CollisionExit = (int)EScriptOverlapEvent.CollisionExit,
	}

	/// <summary>Numbers per transform record: entity, position (3), rotation (4).</summary>
	internal static class CSScriptTransformRecord
	{
		public const int Stride = 8;
	}

	/// <summary>Writes a command batch (what the TypeScript runtime sends; tests and tools use it too).</summary>
	public class CSScriptCommandWriter
	{
		private readonly SlotWriter _writer = new( new SlotAreas() );
		private int _count;

		public CSScriptCommandWriter()
		{
			_writer.Number( 0 );
		}

		public CSScriptCommandWriter Create( int component, int entity, string entityName, string className, IDictionary<string, object?>? fields )
		{
			BeginInternal( EScriptCommand.Create );
			_writer.Number( component );
			_writer.Number( entity );
			_writer.String( entityName );
			_writer.String( className );
			MessageMapper.WriteValue( _writer, fields );
			return this;
		}

		public CSScriptCommandWriter Lifecycle( int component, Lifecycle kind )
		{
			BeginInternal( EScriptCommand.Lifecycle );
			_writer.Number( component );
			_writer.Number( (int)kind );
			return this;
		}

		public CSScriptCommandWriter Hook( Hook hook, float dt )
		{
			BeginInternal( EScriptCommand.Hook );
			_writer.Number( (int)hook );
			_writer.Number( dt );
			return this;
		}

		public CSScriptCommandWriter Event( int component, OverlapEvent kind, int other, string otherName )
		{
			BeginInternal( EScriptCommand.Event );
			_writer.Number( component );
			_writer.Number( (int)kind );
			_writer.Number( other );
			_writer.String( otherName );
			return this;
		}

		public CSScriptCommandWriter Enabled( int component, bool enabled )
		{
			BeginInternal( EScriptCommand.Enabled );
			_writer.Number( component );
			_writer.Bool( enabled );
			return this;
		}

		public CSScriptCommandWriter Destroy( int component )
		{
			BeginInternal( EScriptCommand.Destroy );
			_writer.Number( component );
			return this;
		}

		public CSScriptCommandWriter Transforms( params (int Entity, Vector3 Position, Quaternion Rotation)[] transforms )
		{
			BeginInternal( EScriptCommand.Transforms );
			_writer.Number( transforms.Length );
			foreach ( (int entity, Vector3 position, Quaternion rotation) in transforms )
			{
				_writer.Number( entity );
				_writer.Vector3( position );
				_writer.Quaternion( rotation );
			}
			return this;
		}

		/// <summary>A DataStream batch on its own (SlotWriter.ToBatch), embedded.</summary>
		public CSScriptCommandWriter Stream( SlotAreas batch )
		{
			BeginInternal( EScriptCommand.Stream );
			_writer.Append( batch );
			return this;
		}

		public CSScriptCommandWriter Input( string[] down, string[] justPressed, Dictionary<string, double> values, double moveX, double moveY )
		{
			BeginInternal( EScriptCommand.Input );
			StringsInternal( down );
			StringsInternal( justPressed );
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

		public CSScriptCommandWriter Time( double elapsed, long frameCount, long physicsStepCount )
		{
			BeginInternal( EScriptCommand.Time );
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

		private void BeginInternal( EScriptCommand command )
		{
			_writer.Number( (int)command );
			_count++;
		}

		private void StringsInternal( string[] items )
		{
			_writer.Number( items.Length );
			foreach ( string item in items )
			{
				_writer.String( item );
			}
		}
	}

	/// <summary>Legacy construction name for <see cref="CSScriptCommandWriter"/>.</summary>
	[Obsolete( "Use CSScriptCommandWriter." )]
	public sealed class CommandWriter : CSScriptCommandWriter
	{
	}

	/// <summary>What a phase gave back: written by the host, read by the TypeScript runtime (and by tests).</summary>
	public class FScriptResults
	{
		public List<(int Entity, Vector3 Position, Quaternion Rotation)> Transforms { get; } = new();

		/// <summary>The DataStream batches read back (<see cref="Read"/>); the host's go through <see cref="AddStream"/>.</summary>
		public List<SlotAreas> StreamBatches { get; } = new();

		// the host's batches, embedded one after another as they came (no copy kept per batch)
		private readonly SlotWriter _stream = new( new SlotAreas() );
		private int _streamCount;

		public List<string> Toasts { get; } = new();
		public Dictionary<string, string> Hud { get; } = new();
		public List<(LogLevel Level, string Text)> Logs { get; } = new();
		public List<int> DestroyedEntities { get; } = new();
		public List<(int Component, string Message)> Errors { get; } = new();

		// Indexed by the legacy result entries. The old tuple ABI remains intact.
		private readonly Dictionary<int, (string File, int Line, string Stack)> _logMetadata = new();
		private readonly Dictionary<int, (string File, int Line, string Stack)> _errorMetadata = new();
		private readonly Dictionary<int, string> _logCategories = new();

		internal void AddLog( LogLevel level, string text, string file, int line, string category = "" )
		{
			if ( !string.IsNullOrWhiteSpace( file ) && file.Length <= 512 && line > 0 )
			{
				_logMetadata[ Logs.Count ] = (file, line, "");
			}
			if ( IsLogCategoryInternal( category ) )
			{
				_logCategories[ Logs.Count ] = category;
			}
			Logs.Add( (level, text) );
		}

		private static bool IsLogCategoryInternal( string? category )
		{
			if ( string.IsNullOrEmpty( category ) || category.Length > 64 )
			{
				return false;
			}
			static bool LetterInternal( char c ) => c is >= 'A' and <= 'Z' or >= 'a' and <= 'z';
			if ( !LetterInternal( category[ 0 ] ) )
			{
				return false;
			}
			foreach ( char c in category )
			{
				if ( !LetterInternal( c ) && (c < '0' || c > '9') )
				{
					return false;
				}
			}
			return true;
		}

		internal void AddError( int component, Exception error )
		{
			string stack = error.StackTrace ?? "";
			if ( stack.Length > 0 )
			{
				_errorMetadata[ Errors.Count ] = ("", 0, stack.Length > 2048 ? stack[..2048] : stack);
			}
			Errors.Add( (component, CSScriptExceptionText.Format( error )) );
		}

		private static void WriteMetadataInternal(
			SlotWriter writer, int count,
			Dictionary<int, (string File, int Line, string Stack)> metadata )
		{
			for ( int i = 0; i < count; i++ )
			{
				metadata.TryGetValue( i, out var item );
				writer.String( item.File ?? "" );
				writer.Number( item.Line );
				writer.String( item.Stack ?? "" );
			}
		}

		/// <summary>Nothing to send (a fast hook run needs no results then).</summary>
		public bool IsEmpty => Transforms.Count == 0 && _streamCount == 0 && Toasts.Count == 0 && Hud.Count == 0
			&& Logs.Count == 0 && DestroyedEntities.Count == 0 && Errors.Count == 0;

		/// <summary>A DataStream batch for TypeScript (copied in at once: the stream writes its writer again).</summary>
		internal void AddStream( SlotWriter batch )
		{
			_stream.Append( batch );
			_streamCount++;
		}

		internal void Clear()
		{
			Transforms.Clear();
			_stream.Reset();
			_streamCount = 0;
			Toasts.Clear();
			Hud.Clear();
			Logs.Clear();
			_logMetadata.Clear();
			_logCategories.Clear();
			_errorMetadata.Clear();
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
			writer.Number( _streamCount );
			writer.Concat( _stream );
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
			// Version 1 tail: one triple per existing log/error, in order.
			// Legacy readers stop at Errors and never inspect this tail.
			WriteMetadataInternal( writer, Logs.Count, _logMetadata );
			WriteMetadataInternal( writer, Errors.Count, _errorMetadata );
			// Version 2 appends a category per log; the complete version 1 prefix is unchanged.
			for ( int i = 0; i < Logs.Count; i++ )
			{
				writer.String( _logCategories.GetValueOrDefault( i ) ?? "" );
			}
		}

		public static FScriptResults Read( SlotAreas areas )
		{
			SlotReader reader = new( areas );
			FScriptResults results = new();
			for ( int count = reader.Int(); count > 0; count-- )
			{
				results.Transforms.Add( (reader.Int(), reader.Vector3(), reader.Quaternion()) );
			}
			for ( int count = reader.Int(); count > 0; count-- )
			{
				results.StreamBatches.Add( reader.BatchCopy() );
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

	/// <summary>Legacy construction name for <see cref="FScriptResults"/>.</summary>
	[Obsolete( "Use FScriptResults." )]
	public sealed class ScriptResults : FScriptResults
	{
	}
}