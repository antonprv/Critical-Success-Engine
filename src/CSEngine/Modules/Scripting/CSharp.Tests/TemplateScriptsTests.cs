// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Bridge;
using CSEngine.Messaging;
using System.Numerics;
using System.Reflection;
using TemplateProject;
using Xunit;

namespace CSEngine.Scripting.Tests
{
	/// <summary>The templates' C# components (src/Templates/*/Source/Scripts/*.cs), driven as the engine drives them.</summary>
	public class TemplateScriptsTests
	{
		private static CSScriptHost NewHostInternal()
		{
			CSScriptHost host = new CSScriptHost();
			host.Registry.Register( typeof( TemplateProject.CBallWatcher ).Assembly );
			return host;
		}

		private static FScriptResults RunInternal( CSScriptHost host, CSScriptCommandWriter commands ) => FScriptResults.Read( host.Run( commands.ToAreas() ) );

		/// <summary>A TypeScript stream linked to the host: what it publishes, C# gets with the next phase, and back.</summary>
		private sealed class TypeScript
		{
			public readonly DataStream Stream = new();
			public readonly List<SlotAreas> Outgoing = new();
			private BatchReceiver? _receive;

			public TypeScript()
			{
				Stream.Connect( new DelegateLink( batch => Outgoing.Add( batch.ToBatch() ), receive => _receive = receive ) );
			}

			/// <summary>Takes C#'s batches.</summary>
			public void Receive( FScriptResults results ) => results.StreamBatches.ForEach( batch => _receive!( new SlotReader( batch ) ) );

			/// <summary>Adds what TypeScript has for C# to the commands.</summary>
			public CSScriptCommandWriter Send( CSScriptCommandWriter commands )
			{
				Stream.Flush();
				Outgoing.ForEach( batch => commands.Stream( batch ) );
				Outgoing.Clear();
				return commands;
			}
		}

		[Fact]
		public void BallWatcherIdentifiersResolveToOneCanonicalComponent()
		{
			CSScriptRegistry registry = NewHostInternal().Registry;
			Type? canonical = registry.Find( "CBallWatcher" );
			Assert.NotNull( canonical );
			Assert.Equal( "CBallWatcher", canonical!.Name );
			Assert.Same( canonical, registry.Find( "TemplateProject.CBallWatcher" ) );
			Assert.Same( canonical, registry.Find( "BallWatcher" ) );
			Assert.Same( canonical, registry.Find( "TemplateProject.BallWatcher" ) );
			Assert.Contains( "BallWatcher", registry.Names );
			Assert.Contains( "CBallWatcher", registry.Names );
		}

		[Theory]
		[InlineData( "BallWatcher" )]
		[InlineData( "TemplateProject.BallWatcher" )]
		[InlineData( "CBallWatcher" )]
		[InlineData( "TemplateProject.CBallWatcher" )]
		public void BallWatcherShowsTheHeightAndPublishesLandingsOnTheGroundOnly( string className )
		{
			CSScriptHost host = NewHostInternal();
			TypeScript ts = new();
			List<Dictionary<string, object?>> landings = new();
			ts.Stream.Subscribe<Dictionary<string, object?>>( "Ball.Landed", landings.Add );
			ts.Receive( RunInternal( host, ts.Send( new CSScriptCommandWriter()
				.Create( 1, 5, "Ball", className, new Dictionary<string, object?> { [ "HudKey" ] = "h" } )
				.Lifecycle( 1, Lifecycle.Awake )
				.Lifecycle( 1, Lifecycle.Start ) ) ) );

			FScriptResults results = RunInternal( host, new CSScriptCommandWriter().Transforms( (5, new Vector3( 0, 0, 4.25f ), Quaternion.Identity) ).Hook( Hook.UIUpdate, 0.1f ) );
			Assert.Equal( "Ball height: 4.3 m", results.Hud[ "h" ] );
			RunInternal( host, new CSScriptCommandWriter().Transforms( (5, new Vector3( 0, 0, 1 ), Quaternion.Identity) ).Hook( Hook.UIUpdate, 0.1f ) );
			ts.Receive( RunInternal( host, new CSScriptCommandWriter()
				.Event( 1, OverlapEvent.CollisionEnter, 9, "Wall" )
				.Event( 1, OverlapEvent.CollisionEnter, 8, "Ground" )
				.Event( 1, OverlapEvent.CollisionEnter, 8, "Ground" ) ) );
			Assert.Equal( 2, landings.Count );
			Assert.Equal( 1.0, landings[ 0 ][ "Count" ] );
			Assert.Equal( 4.25, (double)landings[ 0 ][ "Height" ]!, 3 );
			Assert.Equal( 0.0, (double)landings[ 1 ][ "Height" ]! ); // the highest point since the last landing
		}

		[Fact]
		public void TriggerTallyIdentifiersResolveToOneCanonicalComponent()
		{
			CSScriptRegistry registry = NewHostInternal().Registry;
			Type? canonical = registry.Find( "CTriggerTally" );
			Assert.NotNull( canonical );
			Assert.Equal( "CTriggerTally", canonical!.Name );
			Assert.Same( canonical, registry.Find( "TemplateProject.CTriggerTally" ) );
			Assert.Same( canonical, registry.Find( "TriggerTally" ) );
			Assert.Same( canonical, registry.Find( "TemplateProject.TriggerTally" ) );
		}

		[Theory]
		[InlineData( "TriggerTally" )]
		[InlineData( "TemplateProject.TriggerTally" )]
		[InlineData( "CTriggerTally" )]
		[InlineData( "TemplateProject.CTriggerTally" )]
		public void TriggerTallyCountsEntriesOnTheHud( string className )
		{
			CSScriptHost host = NewHostInternal();
			FScriptResults results = RunInternal( host, new CSScriptCommandWriter()
				.Create( 1, 5, "Pad", className, null )
				.Lifecycle( 1, Lifecycle.Start ) );
			Assert.Equal( "Trigger pad: entered 0 times", results.Hud[ "pad.tally" ] );
			results = RunInternal( host, new CSScriptCommandWriter().Event( 1, OverlapEvent.TriggerEnter, 2, "Player" ) );
			Assert.Equal( "Trigger pad: entered 1 time", results.Hud[ "pad.tally" ] );
			results = RunInternal( host, new CSScriptCommandWriter().Event( 1, OverlapEvent.TriggerExit, 2, "Player" ).Event( 1, OverlapEvent.TriggerEnter, 2, "Player" ) );
			Assert.Equal( "Trigger pad: entered 2 times", results.Hud[ "pad.tally" ] );
		}

		[Fact]
		public void TemplatePayloadsUseCanonicalNames()
		{
			Assembly assembly = typeof( CBallWatcher ).Assembly;
			Assert.NotNull( assembly.GetType( "TemplateProject.FMilestone" ) );
			Assert.NotNull( assembly.GetType( "TemplateProject.FPadVisit" ) );
		}

		[Fact]
		public void WalkMilestonesIdentifiersResolveToOneCanonicalComponent()
		{
			CSScriptRegistry registry = NewHostInternal().Registry;
			Type? canonical = registry.Find( "CWalkMilestones" );
			Assert.NotNull( canonical );
			Assert.Equal( "CWalkMilestones", canonical!.Name );
			Assert.Same( canonical, registry.Find( "TemplateProject.CWalkMilestones" ) );
			Assert.Same( canonical, registry.Find( "WalkMilestones" ) );
			Assert.Same( canonical, registry.Find( "TemplateProject.WalkMilestones" ) );
		}

		[Theory]
		[InlineData( "WalkMilestones" )]
		[InlineData( "TemplateProject.WalkMilestones" )]
		[InlineData( "CWalkMilestones" )]
		[InlineData( "TemplateProject.CWalkMilestones" )]
		public void WalkMilestonesCongratulatesAndPublishesEveryMilestoneWalked( string className )
		{
			CSScriptHost host = NewHostInternal();
			TypeScript ts = new();
			List<Dictionary<string, object?>> milestones = new();
			ts.Stream.Subscribe<Dictionary<string, object?>>( "Player.Milestone", milestones.Add );
			// TypeScript's subscription reaches C# with the commands
			RunInternal( host, ts.Send( new CSScriptCommandWriter() )
				.Create( 1, 5, "Player", className, new Dictionary<string, object?> { [ "MilestoneMeters" ] = 10L } )
				.Transforms( (5, new Vector3( 0, 0, 1 ), Quaternion.Identity) )
				.Lifecycle( 1, Lifecycle.Start ) );
			List<string> toasts = new();
			for ( int step = 1; step <= 25; step++ )
			{
				// a metre a step along X, bouncing up and down: only X and Y count
				FScriptResults results = RunInternal( host, new CSScriptCommandWriter().Transforms( (5, new Vector3( 0, step, step % 2 * 3 ), Quaternion.Identity) ).Hook( Hook.PhysicsUpdate, 0.02f ) );
				ts.Receive( results );
				toasts.AddRange( results.Toasts );
			}
			Assert.Equal( new[] { "10 m walked!", "20 m walked!" }, toasts );
			Assert.Equal( new[] { 10.0, 20.0 }, milestones.Select( m => (double)m[ "Meters" ]! ) );
		}

		[Fact]
		public void VisitTimerIdentifiersResolveToOneCanonicalComponent()
		{
			CSScriptRegistry registry = NewHostInternal().Registry;
			Type? canonical = registry.Find( "CVisitTimer" );
			Assert.NotNull( canonical );
			Assert.Equal( "CVisitTimer", canonical!.Name );
			Assert.Same( canonical, registry.Find( "TemplateProject.CVisitTimer" ) );
			Assert.Same( canonical, registry.Find( "VisitTimer" ) );
			Assert.Same( canonical, registry.Find( "TemplateProject.VisitTimer" ) );
		}

		[Theory]
		[InlineData( "VisitTimer" )]
		[InlineData( "TemplateProject.VisitTimer" )]
		[InlineData( "CVisitTimer" )]
		[InlineData( "TemplateProject.CVisitTimer" )]
		public void VisitTimerTimesTheTourFromTheTypeScriptPads( string className )
		{
			CSScriptHost host = NewHostInternal();
			TypeScript ts = new();
			// C#'s subscription reaches TypeScript with the results
			ts.Receive( RunInternal( host, ts.Send( new CSScriptCommandWriter().Create( 1, 5, "Rules", className, null ).Lifecycle( 1, Lifecycle.Start ) ) ) );

			ts.Stream.Publish( "Pad.Visited", new Dictionary<string, object?> { [ "Pad" ] = "A", [ "Visited" ] = 1L, [ "Total" ] = 2L } );
			FScriptResults first = RunInternal( host, ts.Send( new CSScriptCommandWriter().Time( 10, 1, 1 ) ) );
			Assert.Empty( first.Toasts );
			ts.Stream.Publish( "Pad.Visited", new Dictionary<string, object?> { [ "Pad" ] = "B", [ "Visited" ] = 2L, [ "Total" ] = 2L } );
			FScriptResults last = RunInternal( host, ts.Send( new CSScriptCommandWriter().Time( 22.5, 2, 2 ) ) );
			Assert.Equal( new[] { "All 2 pads in 12.5 s" }, last.Toasts );
		}

		[Fact]
		public void CoinHuntUsesCanonicalManagedNamesAndSingletonWording()
		{
			CSScriptHost host = NewHostInternal();
			Type? canonical = host.Registry.Find( "CStreakTracker" );
			Assert.NotNull( canonical );
			Assert.Equal( "CStreakTracker", canonical!.Name );
			Assert.Same( canonical, host.Registry.Find( "TemplateProject.CStreakTracker" ) );
			Assert.Same( canonical, host.Registry.Find( "StreakTracker" ) );
			Assert.Same( canonical, host.Registry.Find( "TemplateProject.StreakTracker" ) );
			Assert.True( typeof( IStreaks ).IsAssignableFrom( canonical ) );
			Assembly assembly = typeof( CBallWatcher ).Assembly;
			Assert.NotNull( assembly.GetType( "TemplateProject.FCoinCollected" ) );
			Assert.NotNull( assembly.GetType( "TemplateProject.FCoinStreak" ) );
			Assert.Single( host.Registry.Installers(), installer => installer.GetType().FullName == "TemplateProject.CSCoinHuntInstaller" );
			IStreakWording wording = host.Container.Resolve<IStreakWording>();
			Assert.Equal( "CSStreakWording", wording.GetType().Name );
			Assert.Same( wording, host.Container.Resolve<IStreakWording>() );
		}

		[Theory]
		[InlineData( "StreakTracker" )]
		[InlineData( "TemplateProject.StreakTracker" )]
		[InlineData( "CStreakTracker" )]
		[InlineData( "TemplateProject.CStreakTracker" )]
		public void StreakTrackerCountsCoinsPickedUpCloseTogether( string className )
		{
			CSScriptHost host = NewHostInternal();
			TypeScript ts = new();
			// TypeScript's side of the bridge: GameRules is the round (IRound) on the "Game" entity
			Round round = new();
			CSScriptBridge typeScript = new() { Resolver = ( type, entity ) => type == typeof( IRound ) && entity == 5 ? round : null };
			CSScriptBridge.Connect( typeScript, host.Bridge );
			CSScriptBridge.Connect( host.Bridge, typeScript );
			List<Dictionary<string, object?>> streaks = new();
			ts.Stream.Subscribe<Dictionary<string, object?>>( "Coin.Streak", streaks.Add );
			ts.Receive( RunInternal( host, ts.Send( new CSScriptCommandWriter().Create( 1, 5, "Game", className, null ).Lifecycle( 1, Lifecycle.Start ) ) ) );
			ts.Receive( RunInternal( host, ts.Send( new CSScriptCommandWriter() ) ) );

			List<string> toasts = new();
			foreach ( double time in new[] { 1.0, 2.0, 4.5, 9.0, 10.0 } )
			{
				round.Left--;
				ts.Stream.Publish( "Coin.Collected", new Dictionary<string, object?> { [ "Coin" ] = $"Coin {time}" } );
				FScriptResults results = RunInternal( host, ts.Send( new CSScriptCommandWriter().Time( time, 1, 1 ) ) );
				ts.Receive( results );
				toasts.AddRange( results.Toasts );
			}
			// the wording is the installer's CSStreakWording; the coins left come from TypeScript
			Assert.Equal( new[] { "Streak x2! 3 to go", "Streak x3! 2 to go", "Streak x2!" }, toasts );
			Assert.Equal( new[] { 2.0, 3.0, 2.0 }, streaks.Select( s => (double)s[ "Count" ]! ) );
			// TypeScript asking the C# component for the best streak (@FromCSharp in GameRules)
			Assert.Equal( 3, typeScript.TypeScript<IStreaks>( 5 ).Best() );
		}

		private sealed class Round : IRound
		{
			public int Left = 5;

			public int CoinsLeft() => Left;

			public double SecondsLeft() => 30;
		}
	}
}