// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using Xunit;

#pragma warning disable CS0618 // The test is the legacy construction name.

namespace CSEngine.Scripting.Tests
{
	public class ScriptRegistryNaming
	{
		[Fact]
		public void LegacyScriptRegistryBuildsTheCanonicalRegistry()
		{
			Type legacy = typeof( ScriptRegistry );
			Type? canonical = legacy.Assembly.GetType( "CSEngine.CSScriptRegistry" );
			Assert.NotNull( canonical );
			Assert.True( canonical!.IsAssignableFrom( legacy ) );
			ScriptRegistry registry = new ScriptRegistry();
			Assert.IsAssignableFrom( canonical, registry );
			registry.Register( typeof( ScriptHostTests ).Assembly );
			Assert.Equal( typeof( Spinner ), registry.Find( "Spinner" ) );
			Assert.Equal( typeof( Spinner ), registry.Find( "CSEngine.Scripting.Tests.Spinner" ) );
			Assert.Null( registry.Find( "Nothing" ) );
		}
	}
}