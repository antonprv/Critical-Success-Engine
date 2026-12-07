// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Bridge;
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

		[Fact]
		public void WritesCallerMetadataAfterTheLegacyResultsWithoutChangingThem()
		{
			CSScriptHost host = new();
			host.Engine.Log.Info( "placed", "Player.cs", 14 );
			host.Engine.Log.Warning( "plain", "", 0 );
			SlotAreas areas = new();
			host.Engine.Results.Write( new SlotWriter( areas ) );

			FScriptResults legacy = FScriptResults.Read( areas );
			Assert.Equal( "Player.cs(14): placed", legacy.Logs[ 0 ].Text );
			Assert.Equal( "plain", legacy.Logs[ 1 ].Text );
			SlotReader reader = new( areas );
			for ( int i = 0; i < 4; i++ ) Assert.Equal( 0, reader.Int() );
			Assert.Equal( 2, reader.Int() );
			Assert.Equal( 0, reader.Int() );
			Assert.Equal( "Player.cs(14): placed", reader.String() );
			Assert.Equal( 1, reader.Int() );
			Assert.Equal( "plain", reader.String() );
			Assert.Equal( 0, reader.Int() );
			Assert.Equal( 0, reader.Int() );
			Assert.Equal( "Player.cs", reader.String() );
			Assert.Equal( 14, reader.Int() );
			Assert.Equal( "", reader.String() );
			Assert.Equal( "", reader.String() );
			Assert.Equal( 0, reader.Int() );
			Assert.Equal( "", reader.String() );
		}

		[Fact]
		public void FailureStackIsSeparateAndDoesNotLeakIntoNextPhase()
		{
			CSScriptHost host = new();
			try
			{
				throw new InvalidOperationException( "metadata failure" );
			}
			catch ( InvalidOperationException error )
			{
				host.Engine.Results.AddError( 7, error );
			}
			SlotAreas areas = new();
			host.TakeResults( areas );
			FScriptResults legacy = FScriptResults.Read( areas );
			Assert.Single( legacy.Errors );
			Assert.Equal( 7, legacy.Errors[ 0 ].Component );
			Assert.StartsWith( "InvalidOperationException: metadata failure", legacy.Errors[ 0 ].Message );
			SlotReader reader = new( areas );
			for ( int i = 0; i < 6; i++ ) Assert.Equal( 0, reader.Int() );
			Assert.Equal( 1, reader.Int() );
			Assert.Equal( 7, reader.Int() );
			Assert.Equal( legacy.Errors[ 0 ].Message, reader.String() );
			Assert.Equal( "", reader.String() );
			Assert.Equal( 0, reader.Int() );
			Assert.Contains( nameof( FailureStackIsSeparateAndDoesNotLeakIntoNextPhase ), reader.String() );

			host.Engine.Log.Info( "plain", "", 0 );
			host.TakeResults( areas );
			reader = new SlotReader( areas );
			for ( int i = 0; i < 4; i++ ) Assert.Equal( 0, reader.Int() );
			Assert.Equal( 1, reader.Int() );
			Assert.Equal( 0, reader.Int() );
			Assert.Equal( "plain", reader.String() );
			Assert.Equal( 0, reader.Int() );
			Assert.Equal( 0, reader.Int() );
			Assert.Equal( "", reader.String() );
			Assert.Equal( 0, reader.Int() );
			Assert.Equal( "", reader.String() );
		}

		[Fact]
		public void CategoriesAppendAfterVersionOneAndDoNotLeakIntoNextPhase()
		{
			CSScriptHost host = new();
			host.Engine.Log.InfoInCategory( "placed", "Gameplay", "Player.cs", 14 );
			host.Engine.Log.WarningInCategory( "plain", "invalid category", "", 0 );
			host.Engine.Log.ErrorInCategory( "kept", "Physics", "Player.cs", 15 );
			host.Engine.Log.Info( "legacy", "Player.cs", 16 );
			SlotAreas areas = new();
			host.TakeResults( areas );
			FScriptResults legacy = FScriptResults.Read( areas );
			Assert.Equal( 4, legacy.Logs.Count );
			Assert.Equal( "Player.cs(14): placed", legacy.Logs[ 0 ].Text );
			Assert.Equal( "Player.cs(16): legacy", legacy.Logs[ 3 ].Text );
			SlotReader reader = new( areas );
			for ( int i = 0; i < 4; i++ )
			{
				Assert.Equal( 0, reader.Int() );
			}
			Assert.Equal( 4, reader.Int() );
			foreach ( var log in legacy.Logs )
			{
				Assert.Equal( (int)log.Level, reader.Int() );
				Assert.Equal( log.Text, reader.String() );
			}
			Assert.Equal( 0, reader.Int() );
			Assert.Equal( 0, reader.Int() );
			foreach ( var source in new[] { ("Player.cs", 14), ("", 0), ("Player.cs", 15), ("Player.cs", 16) } )
			{
				Assert.Equal( source.Item1, reader.String() );
				Assert.Equal( source.Item2, reader.Int() );
				Assert.Equal( "", reader.String() );
			}
			Assert.Equal( "Gameplay", reader.String() );
			Assert.Equal( "", reader.String() );
			Assert.Equal( "Physics", reader.String() );
			Assert.Equal( "", reader.String() );
			host.Engine.Log.Warning( "next", "", 0 );
			host.TakeResults( areas );
			reader = new SlotReader( areas );
			for ( int i = 0; i < 4; i++ )
			{
				Assert.Equal( 0, reader.Int() );
			}
			Assert.Equal( 1, reader.Int() );
			Assert.Equal( 1, reader.Int() );
			Assert.Equal( "next", reader.String() );
			Assert.Equal( 0, reader.Int() );
			Assert.Equal( 0, reader.Int() );
			Assert.Equal( "", reader.String() );
			Assert.Equal( 0, reader.Int() );
			Assert.Equal( "", reader.String() );
			Assert.Equal( "", reader.String() );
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
