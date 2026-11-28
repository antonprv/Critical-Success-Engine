// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Bridge;
using Xunit;

#pragma warning disable CS0618 // The test is the legacy construction name.

namespace CSEngine.Scripting.Tests
{
	public class ScriptResultsNaming
	{
		[Fact]
		public void LegacyScriptResultsBuildsTheCanonicalResults()
		{
			Type legacy = typeof( ScriptResults );
			Type? canonical = legacy.Assembly.GetType( "CSEngine.FScriptResults" );
			Assert.NotNull( canonical );
			Assert.True( canonical!.IsAssignableFrom( legacy ) );
			ScriptResults built = new ScriptResults();
			built.Toasts.Add( "landed" );
			built.Hud[ "height" ] = "1";
			SlotAreas areas = new SlotAreas();
			built.Write( new SlotWriter( areas ) );
			var read = ScriptResults.Read( areas );
			Assert.IsAssignableFrom( canonical, built );
			Assert.Equal( "CSEngine.FScriptResults", read.GetType().FullName );
			Assert.Equal( "landed", Assert.Single( read.Toasts ) );
			Assert.Equal( "1", read.Hud[ "height" ] );
			Assert.Empty( read.Transforms );
			Assert.Empty( read.Errors );
		}
	}
}