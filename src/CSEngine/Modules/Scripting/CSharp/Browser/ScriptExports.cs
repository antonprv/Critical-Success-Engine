// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Bridge;
using System;
using System.Diagnostics.CodeAnalysis;
using System.Reflection;
using System.Reflection.Metadata;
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
		private static CSScriptHost? _host;
		private static Assembly? _assembly;
		private static int _coordinateVersion;

		/// <summary>The transform axes declared by the game's assembly.</summary>
		[JSExport]
		public static int CoordinateVersion() => _coordinateVersion;

		/// <summary>Version of the optional metadata tail in phase results.</summary>
		[JSExport]
		public static int LogMetadataVersion() => 1;

		/// <summary>Starts the host with the components of <paramref name="assemblyName"/>; returns their names (comma-separated).</summary>
		[JSExport]
		[UnconditionalSuppressMessage( "Trimming", "IL2026", Justification = "The game assembly is rooted (Sdk/CSEngine.Game.targets)." )]
		public static string Start( string assemblyName )
		{
			_host = new CSScriptHost();
			_host.Bridge.SendSlot = depth => CallTypeScriptSlotInternal( depth, _host.Bridge.Slots.Outgoing( depth ).Version );
			_host.Bridge.SendFast = CallTypeScriptFastInternal;
			_host.Bridge.TakeTypeScriptError = TakeTypeScriptErrorInternal;
			Assembly assembly = Assembly.Load( assemblyName );
			_coordinateVersion = 1;
			foreach ( AssemblyMetadataAttribute item in assembly.GetCustomAttributes<AssemblyMetadataAttribute>() )
			{
				if ( item.Key == "CSEngine.CoordinateVersion" )
				{
					_coordinateVersion = item.Value switch
					{
						"1" => 1,
						"2" => 2,
						_ => throw new InvalidOperationException( $"Unsupported script coordinate version: {item.Value}" ),
					};
				}
			}
			_host.Registry.Register( assembly );
			_assembly = assembly;
			return string.Join( ",", _host.Registry.Names );
		}

		/// <summary>Whether this runtime can apply managed Hot Reload deltas.</summary>
		[JSExport]
		public static bool HotReloadSupported() => MetadataUpdater.IsSupported;

		/// <summary>The module identity that a managed delta must target.</summary>
		[JSExport]
		public static string GetModuleVersionId() => ScriptAssembly.ManifestModule.ModuleVersionId.ToString( "D" );

		/// <summary>Applies a Roslyn method-body delta to the loaded game assembly.</summary>
		[JSExport]
		public static void ApplyUpdate(
			string expectedModuleVersionId,
			string metadataDelta,
			string ilDelta,
			string pdbDelta
		)
		{
			Assembly assembly = ScriptAssembly;

			if ( !Guid.TryParse( expectedModuleVersionId, out Guid expected )
				|| assembly.ManifestModule.ModuleVersionId != expected )
			{
				throw new InvalidOperationException( "The managed Hot Reload delta targets a stale assembly revision." );
			}
			if ( !MetadataUpdater.IsSupported )
			{
				throw new PlatformNotSupportedException( "This .NET runtime does not support managed Hot Reload." );
			}

			byte[] metadata = DecodeDelta( metadataDelta, "metadata" );
			byte[] il = DecodeDelta( ilDelta, "IL" );
			byte[] pdb = DecodeDelta( pdbDelta, "PDB" );

			MetadataUpdater.ApplyUpdate( assembly, metadata, il, pdb );
		}

		private static Assembly ScriptAssembly => _assembly
			?? throw new InvalidOperationException( "ScriptExports.Start was not called" );

		private const int MaxHotReloadDeltaBytes = 16 * 1024 * 1024;

		private static byte[] DecodeDelta( string value, string name )
		{
			if ( string.IsNullOrEmpty( value ) || value.Length > ( MaxHotReloadDeltaBytes * 4 / 3 ) + 8 )
			{
				throw new ArgumentException( $"The managed Hot Reload {name} delta is empty or too large.", name );
			}
			byte[] bytes = Convert.FromBase64String( value );

			if ( bytes.Length == 0 || bytes.Length > MaxHotReloadDeltaBytes )
			{
				throw new ArgumentException( $"The managed Hot Reload {name} delta is empty or too large.", name );
			}
			return bytes;
		}

		/// <summary>One phase: commands in the phase slot (way 2), results out in it (see Protocol.cs); its version.</summary>
		[JSExport]
		public static int Run() => Host.Run( Host.Bridge.Slots.Phase ).Version;

		// The shared slots (Bridge/SharedSlots.cs): a call is written into typed areas both sides read in place. A call's
		// answer carries the slot's version with its status ((version << 1) | ok): an area that grew (moved) is viewed anew.

		[JSExport]
		public static int SlotDepths() => CSScriptSharedSlots.Depths;

		/// <summary>Where an area of a slot is (way 0: incoming, 1: outgoing; kind 0: numbers, 1: string units, 2: bytes).</summary>
		[JSExport]
		public static int AreaAddress( int way, int depth, int kind ) => (int)Host.Bridge.Slots.AreaAddress( way, depth, kind );

		[JSExport]
		public static int AreaLength( int way, int depth, int kind ) => Host.Bridge.Slots.AreaLength( way, depth, kind );

		[JSExport]
		public static void GrowArea( int way, int depth, int kind, int count ) => Host.Bridge.Slots.GrowArea( way, depth, kind, count );

		/// <summary>TypeScript calling a contract implemented in C#, written in an incoming slot: (version &lt;&lt; 1) | ok.</summary>
		[JSExport]
		public static int CallSlot( int depth )
		{
			int ok = Host.Bridge.ServeSlot( depth );
			return ( Host.Bridge.Slots.Incoming( depth ).Version << 1 ) | ok;
		}

		/// <summary>C# calling TypeScript, written in an outgoing slot of this version: 1, or 0 when it threw.</summary>
		[JSImport( "CallSlot", "cse-bridge" )]
		private static partial int CallTypeScriptSlotInternal( int depth, int version );

		// A hook run without commands (CSScriptHost.RunHookFast): numbers, and the poses in the shared pose area.

		[JSExport]
		public static int PosesAddress() => (int)Host.Bridge.Slots.PosesAddress;

		[JSExport]
		public static int PoseCapacity() => Host.Bridge.Slots.PoseCapacity;

		[JSExport]
		public static void GrowPoses( int count ) => Host.Bridge.Slots.GrowPoses( count );

		[JSExport]
		public static int HookArgsAddress() => (int)Host.Bridge.Slots.HookArgsAddress;

		/// <summary>A fast hook run with the numbers in <see cref="SharedSlots.HookArgs"/>.</summary>
		[JSExport]
		public static int RunHookFast()
		{
			double[] a = Host.Bridge.Slots.HookArgs;
			return Host.RunHookFast( (Hook)(int)a[ 0 ], (float)a[ 1 ], a[ 2 ], (long)a[ 3 ], (long)a[ 4 ], (int)a[ 5 ] );
		}

		/// <summary>A fast hook run's other results, written in the phase slot; its version.</summary>
		[JSExport]
		public static int TakeResults() => Host.TakeResults( Host.Bridge.Slots.Phase ).Version;

		// The fast calls (Bridge/SharedSlots.cs): a contract's methods of numbers alone, as doubles in place.

		/// <summary>Where the fast calls' numbers are in the WebAssembly memory.</summary>
		[JSExport]
		public static int FastAddress() => (int)Host.Bridge.Slots.FastAddress;

		[JSExport]
		public static int FastLength() => CSScriptSharedSlots.FastLength;

		/// <summary>TypeScript calling C# with its numbers in an incoming fast slot: 1, or 0 (then TakeError).</summary>
		[JSExport]
		public static int CallFast( int depth ) => Host.Bridge.ServeFast( depth );

		[JSExport]
		public static string TakeError() => Host.Bridge.TakeError();

		/// <summary>C# calling TypeScript with its numbers in an outgoing fast slot: 1, or 0 (then TakeError).</summary>
		[JSImport( "CallFast", "cse-bridge" )]
		private static partial int CallTypeScriptFastInternal( int depth );

		[JSImport( "TakeError", "cse-bridge" )]
		private static partial string TakeTypeScriptErrorInternal();

		private static CSScriptHost Host => _host ?? throw new InvalidOperationException( "ScriptExports.Start was not called" );
	}
}