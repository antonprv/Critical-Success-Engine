// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Bridge;
using Xunit;

#pragma warning disable CS0618 // The test is the legacy construction name.

namespace CSEngine.Scripting.Tests
{
	public class ScriptBridgeNaming
	{
		[Fact]
		public void LegacyScriptBridgeBuildsTheCanonicalBridge()
		{
			Type legacy = typeof( ScriptBridge );
			Type? canonical = legacy.Assembly.GetType( "CSEngine.Bridge.CSScriptBridge" );
			Assert.NotNull( canonical );
			Assert.True( canonical!.IsAssignableFrom( legacy ) );
			ScriptBridge bridge = new ScriptBridge();
			Assert.IsAssignableFrom( canonical, bridge );
			Assert.NotNull( bridge.Slots );
			object? noEntity = canonical.GetField( "NoEntity" )?.GetRawConstantValue();
			Assert.Equal( ScriptBridge.NoEntity, Assert.IsType<int>( noEntity ) );
			Assert.Equal( -1, ScriptBridge.NoEntity );
		}
	}
}