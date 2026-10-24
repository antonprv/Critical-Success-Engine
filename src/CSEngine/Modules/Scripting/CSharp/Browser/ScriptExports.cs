// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Bridge;
using System;
using System.Diagnostics.CodeAnalysis;
using System.Reflection;
using System.Runtime.InteropServices.JavaScript;
using System.Runtime.Versioning;

namespace CSEngine.Browser
{
	/// <summary>
	/// What the TypeScript runtime calls (Core/Source/Engine/Scripting/CSharpScripts.ts): start the host on the game's
	/// assembly, then one <see cref="Run"/> per phase.
	/// </summary>
	[SupportedOSPlatform( "browser" )]
	public static partial class ScriptExports
	{
		private static ScriptHost? _host;

		/// <summary>Starts the host with the components of <paramref name="assemblyName"/>; returns their names (comma-separated).</summary>
		[JSExport]
		[UnconditionalSuppressMessage( "Trimming", "IL2026", Justification = "The game assembly is rooted (Sdk/CSEngine.Game.targets)." )]
		public static string Start( string assemblyName )
		{
			_host = new ScriptHost();
			_host.Bridge.Send = CallTypeScript;
			_host.Bridge.SendSlot = CallTypeScriptSlot;
			_host.Bridge.TakeTypeScriptOverflow = TakeTypeScriptOverflow;
			_host.Bridge.SendFast = CallTypeScriptFast;
			_host.Bridge.TakeTypeScriptError = TakeTypeScriptError;
			_host.Registry.Register( Assembly.Load( assemblyName ) );
			return string.Join( ",", _host.Registry.Names );
		}

		/// <summary>One phase: commands in, results out (both MessagePack, see Protocol.cs).</summary>
		[JSExport]
		public static byte[] Run( byte[] commands ) => Host.Run( commands );

		/// <summary>TypeScript calling a contract implemented in C# (see Bridge/Contracts.cs).</summary>
		[JSExport]
		public static byte[] Call( byte[] request ) => Host.Call( request );

		/// <summary>C# calling a contract implemented in TypeScript: the runtime's "cse-bridge" module answers.</summary>
		[JSImport( "Call", "cse-bridge" )]
		private static partial byte[] CallTypeScript( byte[] request );

		// The shared slots (Bridge/SharedSlots.cs): a call carries only where and how long its message is.

		/// <summary>Where the shared slots are in the WebAssembly memory.</summary>
		[JSExport]
		public static int SlotsAddress() => (int)Host.Bridge.Slots.Address;

		[JSExport]
		public static int SlotSize() => SharedSlots.SlotSize;

		[JSExport]
		public static int SlotDepths() => SharedSlots.Depths;

		/// <summary>TypeScript calling C# with its request in an incoming slot; the answer's length (-1: TakeOverflow).</summary>
		[JSExport]
		public static int CallSlot( int depth, int length ) => Host.Bridge.ServeSlot( depth, length );

		[JSExport]
		public static byte[] TakeOverflow() => Host.Bridge.TakeOverflow();

		/// <summary>C# calling TypeScript with its request in an outgoing slot; the answer's length (-1: TakeOverflow).</summary>
		[JSImport( "CallSlot", "cse-bridge" )]
		private static partial int CallTypeScriptSlot( int depth, int length );

		[JSImport( "TakeOverflow", "cse-bridge" )]
		private static partial byte[] TakeTypeScriptOverflow();

		// A hook run without MessagePack (ScriptHost.RunHookFast): numbers, and the poses in the shared pose area.

		[JSExport]
		public static int PosesAddress() => (int)Host.Bridge.Slots.PosesAddress;

		[JSExport]
		public static int PoseCapacity() => Host.Bridge.Slots.PoseCapacity;

		[JSExport]
		public static void GrowPoses( int count ) => Host.Bridge.Slots.GrowPoses( count );

		[JSExport]
		public static int RunHookFast( int hook, double dt, double elapsed, double frameCount, double physicsStepCount, int poseCount ) =>
			Host.RunHookFast( (Hook)hook, (float)dt, elapsed, (long)frameCount, (long)physicsStepCount, poseCount );

		[JSExport]
		public static byte[] TakeResults() => Host.TakeResults();

		// The fast calls (Bridge/SharedSlots.cs): a contract's methods of numbers alone, as doubles in place.

		/// <summary>Where the fast calls' numbers are in the WebAssembly memory.</summary>
		[JSExport]
		public static int FastAddress() => (int)Host.Bridge.Slots.FastAddress;

		[JSExport]
		public static int FastLength() => SharedSlots.FastLength;

		/// <summary>TypeScript calling C# with its numbers in an incoming fast slot: 1, or 0 (then TakeError).</summary>
		[JSExport]
		public static int CallFast( int depth ) => Host.Bridge.ServeFast( depth );

		[JSExport]
		public static string TakeError() => Host.Bridge.TakeError();

		/// <summary>C# calling TypeScript with its numbers in an outgoing fast slot: 1, or 0 (then TakeError).</summary>
		[JSImport( "CallFast", "cse-bridge" )]
		private static partial int CallTypeScriptFast( int depth );

		[JSImport( "TakeError", "cse-bridge" )]
		private static partial string TakeTypeScriptError();

		private static ScriptHost Host => _host ?? throw new InvalidOperationException( "ScriptExports.Start was not called" );
	}
}