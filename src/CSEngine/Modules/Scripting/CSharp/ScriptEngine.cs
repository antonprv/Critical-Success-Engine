// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Messaging;
using System.Collections.Generic;
using System.Numerics;
using System.Runtime.CompilerServices;

namespace CSEngine
{
	/// <summary>What a C# component reaches through <see cref="Component.Engine"/>.</summary>
	public class ScriptEngine
	{
		internal readonly FScriptResults Results = new();

		internal ScriptEngine()
		{
#pragma warning disable CS0618 // Preserve the legacy World property contract.
			World = new World( this );
#pragma warning restore CS0618
			ScriptUi = new CSScriptUi( Results );
			ScriptLog = new CSScriptLog( Results );
			ScriptStream = new CSDataStream( error => Log.Error( $"DataStream subscriber failed: {error}" ) );
		}

		/// <summary>
		/// The DataStream shared with TypeScript: what C# publishes reaches TypeScript subscribers of the tag (and the
		/// other way round), as plain data on the other side and as your own types here.
		/// </summary>
		public DataStream Stream => ScriptStream;

		internal CSDataStream ScriptStream { get; }

		public TimeInfo Time => ScriptTime;
		internal CSScriptTimeInfo ScriptTime { get; } = new();

#pragma warning disable CS0618 // Preserve the legacy World property contract.
		public World World { get; }
#pragma warning restore CS0618

		public Ui Ui => ScriptUi;
		internal CSScriptUi ScriptUi { get; }

		public Log Log => ScriptLog;
		internal CSScriptLog ScriptLog { get; }

		/// <summary>The player's input as of the last input phase.</summary>
		public Input Input => ScriptInput;
		internal CSScriptInput ScriptInput { get; } = new();
	}

	/// <summary>The canonical scripting engine exposed to managed scripts.</summary>
	public sealed class CSScriptEngine : ScriptEngine
	{
		internal CSScriptEngine()
		{
		}
	}

	public class TimeInfo
	{
		/// <summary>Seconds of the current phase (frame or physics step).</summary>
		public float Delta { get; internal set; }

		/// <summary>Seconds since the engine started.</summary>
		public double Elapsed { get; internal set; }

		public long FrameCount { get; internal set; }

		public long PhysicsStepCount { get; internal set; }
	}

	/// <summary>The game's HUD and toasts (the engine's UI shows them).</summary>
	public class Ui
	{
		private readonly FScriptResults _results;

		internal Ui( FScriptResults results )
		{
			_results = results;
		}

		/// <summary>A short message (bottom right).</summary>
		public void Toast( string text ) => _results.Toasts.Add( text );

		/// <summary>A HUD line by key (top left); set it again to change it.</summary>
		public void SetHud( string key, string text ) => _results.Hud[ key ] = text;
	}

	/// <summary>Numeric log severities shared with TypeScript.</summary>
	public enum EScriptLogLevel
	{
		Info = 0,
		Warning = 1,
		Error = 2,
	}

	/// <summary>Log severities exposed by the legacy results collection.</summary>
	public enum LogLevel
	{
		Info = (int)EScriptLogLevel.Info,
		Warning = (int)EScriptLogLevel.Warning,
		Error = (int)EScriptLogLevel.Error,
	}

	/// <summary>The engine's log (the browser console and the log server).</summary>
	public class Log
	{
		private readonly FScriptResults _results;

		internal Log( FScriptResults results )
		{
			_results = results;
		}

		public void Info(
			string text,
			[CallerFilePath] string file = "",
			[CallerLineNumber] int line = 0 ) =>
			WriteInternal( EScriptLogLevel.Info, text, file, line );

		public void Warning(
			string text,
			[CallerFilePath] string file = "",
			[CallerLineNumber] int line = 0 ) =>
			WriteInternal( EScriptLogLevel.Warning, text, file, line );

		public void Error(
			string text,
			[CallerFilePath] string file = "",
			[CallerLineNumber] int line = 0 ) =>
			WriteInternal( EScriptLogLevel.Error, text, file, line );

		// Keep the original file/line overloads unambiguous and binary compatible.
		public void InfoInCategory(
			string text, string category,
			[CallerFilePath] string file = "",
			[CallerLineNumber] int line = 0 ) =>
			WriteInternal( EScriptLogLevel.Info, text, file, line, category );

		public void WarningInCategory(
			string text, string category,
			[CallerFilePath] string file = "",
			[CallerLineNumber] int line = 0 ) =>
			WriteInternal( EScriptLogLevel.Warning, text, file, line, category );

		public void ErrorInCategory(
			string text, string category,
			[CallerFilePath] string file = "",
			[CallerLineNumber] int line = 0 ) =>
			WriteInternal( EScriptLogLevel.Error, text, file, line, category );

		private void WriteInternal( EScriptLogLevel level, string text, string file, int line, string category = "" ) =>
			_results.AddLog( (LogLevel)level, CSScriptLogOrigin.Format( text, file, line ), file, line, category );
	}

	/// <summary>The player's input: actions of the project's input manifest, as in TypeScript's InputService.</summary>
	public class Input
	{
		internal HashSet<string> Down = new();
		internal HashSet<string> Pressed = new();
		internal Dictionary<string, double> Values = new();

		public bool IsActionDown( string action ) => Down.Contains( action );

		public bool ActionJustPressed( string action ) => Pressed.Contains( action );

		/// <summary>An axis action's value (0 when it is not one).</summary>
		public float ActionValue( string action ) => Values.TryGetValue( action, out double value ) ? (float)value : 0;

		/// <summary>The movement actions as a vector (x right, y forward).</summary>
		public Vector2 MoveVector { get; internal set; }
	}

	/// <summary>The managed scripting time service.</summary>
	public sealed class CSScriptTimeInfo : TimeInfo
	{
		internal CSScriptTimeInfo()
		{
		}
	}

	/// <summary>The managed scripting ui service.</summary>
	public sealed class CSScriptUi : Ui
	{
		internal CSScriptUi( FScriptResults results ) : base( results )
		{
		}
	}

	/// <summary>The managed scripting log service.</summary>
	public sealed class CSScriptLog : Log
	{
		internal CSScriptLog( FScriptResults results ) : base( results )
		{
		}
	}

	/// <summary>The managed scripting input service.</summary>
	public sealed class CSScriptInput : Input
	{
		internal CSScriptInput()
		{
		}
	}
}