// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Bridge;
using System.Runtime.CompilerServices;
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
			host.Engine.Log.Info( "one" ); int infoLine = LineInternal();
			host.Engine.Log.Warning( "two" ); int warningLine = LineInternal();
			host.Engine.Log.Error( "three" ); int errorLine = LineInternal();
			SlotAreas areas = new();
			host.Engine.Results.Write( new SlotWriter( areas ) );
			List<(LogLevel Level, string Text)> logs = FScriptResults.Read( areas ).Logs;
			Assert.Equal( new[] { 0, 1, 2 }, logs.Select( log => (int)log.Level ) );
			Assert.EndsWith( $"ScriptLogLevelNaming.cs({infoLine}): one", logs[ 0 ].Text.Replace( '\\', '/' ) );
			Assert.EndsWith( $"ScriptLogLevelNaming.cs({warningLine}): two", logs[ 1 ].Text.Replace( '\\', '/' ) );
			Assert.EndsWith( $"ScriptLogLevelNaming.cs({errorLine}): three", logs[ 2 ].Text.Replace( '\\', '/' ) );
		}

		private static int LineInternal( [CallerLineNumber] int line = 0 ) => line;
	}
}