// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using Xunit;

#pragma warning disable CS0618 // The test is the legacy construction name.

namespace CSEngine.Scripting.Tests
{
	public class ScriptHostNaming
	{
		[Fact]
		public void LegacyScriptHostBuildsTheCanonicalHost()
		{
			Type legacy = typeof( ScriptHost );
			Type? canonical = legacy.Assembly.GetType( "CSEngine.CSScriptHost" );
			Assert.NotNull( canonical );
			Assert.True( canonical!.IsAssignableFrom( legacy ) );
			ScriptHost host = new ScriptHost();
			Assert.IsAssignableFrom( canonical, host );
			Assert.NotNull( host.Engine );
			Assert.NotNull( host.Registry );
			Assert.NotNull( host.Bridge );
			object? moved = canonical.GetField( "PosesMoved" )?.GetRawConstantValue();
			Assert.Equal( ScriptHost.PosesMoved, Assert.IsType<int>( moved ) );
			Assert.Equal( 1 << 29, ScriptHost.PosesMoved );
		}
	}
}