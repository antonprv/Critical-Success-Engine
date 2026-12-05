// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Runtime.CompilerServices;
using Xunit;

namespace CSEngine.Scripting.Tests
{
	public class ScriptLogOriginTests
	{
		[Fact]
		public void InfoWarningAndErrorKeepTheCallerFileAndLine()
		{
			CSScriptHost host = new();
			host.Engine.Log.Info( "placed" ); int infoLine = LineInternal();
			host.Engine.Log.Warning( "careful" ); int warningLine = LineInternal();
			host.Engine.Log.Error( "failed" ); int errorLine = LineInternal();

			AssertOriginInternal( host.Engine.Results.Logs[ 0 ], LogLevel.Info, infoLine, "placed" );
			AssertOriginInternal( host.Engine.Results.Logs[ 1 ], LogLevel.Warning, warningLine, "careful" );
			AssertOriginInternal( host.Engine.Results.Logs[ 2 ], LogLevel.Error, errorLine, "failed" );
		}

		[Fact]
		public void MissingCallerLeavesTheTextUnchanged()
		{
			CSScriptHost host = new();
			host.Engine.Log.Info( "plain", "", 0 );
			host.Engine.Log.Warning( "plain", " ", -1 );
			host.Engine.Log.Error( "kept", "Player.cs", 8 );

			Assert.Equal( "plain", host.Engine.Results.Logs[ 0 ].Text );
			Assert.Equal( "plain", host.Engine.Results.Logs[ 1 ].Text );
			Assert.Equal( "Player.cs(8): kept", host.Engine.Results.Logs[ 2 ].Text );
			Assert.Equal( "plain", CSScriptLogOrigin.Format( "plain", null, 12 ) );
			Assert.Equal( "plain", CSScriptLogOrigin.Format( "plain", "Player.cs", 0 ) );
		}

		private static void AssertOriginInternal(
			(LogLevel Level, string Text) log,
			LogLevel level,
			int line,
			string text )
		{
			Assert.Equal( level, log.Level );
			Assert.EndsWith( $"ScriptLogOriginTests.cs({line}): {text}", log.Text.Replace( '\\', '/' ) );
		}

		private static int LineInternal( [CallerLineNumber] int line = 0 ) => line;
	}
}
