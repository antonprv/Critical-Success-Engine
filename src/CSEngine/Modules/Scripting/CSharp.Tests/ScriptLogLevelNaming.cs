// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Bridge;
using Xunit;

namespace CSEngine.Scripting.Tests
{
	public class ScriptLogLevelNaming
	{
		[Fact]
		public void CanonicalLevelsKeepLegacyWireValues()
		{
			Type? canonical = typeof( LogLevel ).Assembly.GetType( "CSEngine.EScriptLogLevel" );
			Assert.NotNull( canonical );
			Assert.Equal( new[] { "Info", "Warning", "Error" }, Enum.GetNames( canonical! ) );
			CSScriptHost host = new();
			host.Engine.Log.Info( "one" );
			host.Engine.Log.Warning( "two" );
			host.Engine.Log.Error( "three" );
			SlotAreas areas = new();
			host.Engine.Results.Write( new SlotWriter( areas ) );
			List<(LogLevel Level, string Text)> logs = FScriptResults.Read( areas ).Logs;
			Assert.Equal( new[] { (0, "one"), (1, "two"), (2, "three") },
				logs.Select( log => ((int)log.Level, log.Text) ) );
		}
	}
}