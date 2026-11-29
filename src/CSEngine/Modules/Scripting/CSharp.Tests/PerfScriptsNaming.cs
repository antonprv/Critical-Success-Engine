// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Bridge;
using PerfSuite;
using System.Numerics;
using Xunit;

namespace CSEngine.Scripting.Tests
{
	public class PerfScriptsNaming
	{
		private sealed class CSClock : IClock
		{
			public int Calls;

			public double Now()
			{
				Calls++;
				return 1.25;
			}
		}

		private static CSScriptHost NewHostInternal()
		{
			CSScriptHost host = new();
			host.Registry.Register( typeof( ICounter ).Assembly );
			return host;
		}

		[Fact]
		public void AllIdentifiersResolveToOneCanonicalComponent()
		{
			CSScriptRegistry registry = NewHostInternal().Registry;
			Type? canonical = registry.Find( "CInteropTarget" );
			Assert.NotNull( canonical );
			Assert.Equal( "CInteropTarget", canonical!.Name );
			Assert.Same( canonical, registry.Find( "PerfSuite.CInteropTarget" ) );
			Assert.Same( canonical, registry.Find( "InteropTarget" ) );
			Assert.Same( canonical, registry.Find( "PerfSuite.InteropTarget" ) );
			Assert.True( typeof( ICounter ).IsAssignableFrom( canonical ) );
		}

		[Theory]
		[InlineData( "InteropTarget" )]
		[InlineData( "PerfSuite.InteropTarget" )]
		[InlineData( "CInteropTarget" )]
		[InlineData( "PerfSuite.CInteropTarget" )]
		public void PreservesBidirectionalInteropAndAuthoredFields( string className )
		{
			CSScriptHost host = NewHostInternal();
			CSClock clock = new();
			CSScriptBridge typeScript = new() { Resolver = ( type, entity ) => type == typeof( IClock ) && entity == 5 ? clock : null };
			CSScriptBridge.Connect( typeScript, host.Bridge );
			CSScriptBridge.Connect( host.Bridge, typeScript );

			FScriptResults results = FScriptResults.Read( host.Run( new CSScriptCommandWriter()
				.Create( 1, 5, "Interop", className, new Dictionary<string, object?> { [ "CallsPerFrame" ] = 3 } )
				.Lifecycle( 1, Lifecycle.Awake )
				.Hook( Hook.Update, 0.016f )
				.ToAreas() ) );

			Assert.Empty( results.Errors );
			Assert.Equal( 3, clock.Calls );
			ICounter counter = typeScript.TypeScript<ICounter>( 5 );
			Assert.Equal( 2, counter.Add( 2 ) );
			Assert.Equal( 7, counter.Add( 5 ) );
			Probe probe = new() { Id = 17, At = new Vector3( 1, 2, 3 ), Name = "probe" };
			Probe returned = counter.Echo( probe );
			Assert.Equal( probe.Id, returned.Id );
			Assert.Equal( probe.At, returned.At );
			Assert.Equal( probe.Name, returned.Name );
		}
	}
}
