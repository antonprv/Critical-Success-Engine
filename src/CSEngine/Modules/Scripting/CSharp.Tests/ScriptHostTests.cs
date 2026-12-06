// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Bridge;
using CSEngine.Messaging;
using System.Numerics;
using System.Reflection;
using Xunit;

namespace CSEngine.Scripting.Tests
{
	/// <summary>A component written the way a game's script is.</summary>
	[ShowAs( "Spin Driver" )]
	public sealed class Spinner : CScriptComponent
	{
		public float Speed = 1;
		public enum EMode { Idle, Running }
		[Expose]
		public EMode Mode = EMode.Idle;
		[Expose]
		public Vector2 Offset = new( 9, 8 );
		[Expose]
		public Vector3 Direction = new( 7, 6, 5 );
		[Expose]
		public Vector2 InvalidOffset = new( float.NaN, 0 );
		[Expose, InspectorSlider( 0, 10 )]
		public int Count = 4;
		[Expose]
		public double InvalidNumber = double.PositiveInfinity;
		public static (Vector2 Offset, Vector3 Direction) SeenVectors;
		[Expose]
		public EMode UnsafeMode => throw new InvalidOperationException();
		public EMode HiddenMode = EMode.Running;
		public string Label { get; set; } = "";
		public static readonly List<string> Calls = new();

		public override void Awake()
		{
			SeenVectors = (Offset, Direction);
			Calls.Add( $"Awake {Entity.Name} {Speed} {Label}" );
		}

		public override void Start() => Calls.Add( $"Start {Entity.Name}" );

		public override void Update( float dt )
		{
			Calls.Add( $"Update {dt}" );
			Transform.Position += new Vector3( Speed * dt, 0, 0 );
		}

		public override void OnPhysicsUpdate( float dt ) => Calls.Add( $"Physics {dt}" );

		public override void OnInputUpdate( Input input, float dt )
		{
			if ( input.ActionJustPressed( "Jump" ) )
			{
				Calls.Add( $"Jump {input.ActionValue( "Throttle" )} {input.MoveVector}" );
			}
		}

		public override void OnUIUpdate( float dt ) => Engine.Ui.SetHud( "spin", $"{Transform.Position.X}" );

		public override void OnTriggerEnter( CSEntity other ) => Calls.Add( $"TriggerEnter {other.Name}" );

		public override void OnTriggerExit( CSEntity other ) => Calls.Add( $"TriggerExit {other.Name}" );

		public override void OnCollisionEnter( CSEntity other ) => Calls.Add( $"CollisionEnter {other.Id}" );

		public override void OnCollisionExit( CSEntity other ) => Calls.Add( $"CollisionExit {other.Id}" );

		public override void OnEnable() => Calls.Add( "Enable" );

		public override void OnDisable() => Calls.Add( "Disable" );

		public override void OnDestroy() => Calls.Add( "Destroy" );
	}

	public sealed class Collector : Component
	{
		public int Collected;

		public override void Start() => Engine.Stream.Subscribe<Coin>( "Coin.Collected", coin => Collected += coin.Value );

		public override void OnTriggerEnter( CSEntity other )
		{
			Engine.Stream.Publish( "Coin.Collected", new Coin( 5, other.Name ) );
			Engine.Ui.Toast( $"Collected {other.Name}" );
			Engine.Log.Info( "collected" );
			Entity.Destroy();
		}
	}

	public sealed record Coin( int Value, string Name );

	public sealed class Faulty : Component
	{
		public override void Update( float dt ) => throw new InvalidOperationException( "broken" );
	}

	public abstract class NotAComponent : Component
	{
	}

	public sealed class CCollectionBindingProbe : CScriptComponent
	{
		[Expose]
		public bool LiveFlag;
		[Expose]
		public string LiveText = "running";
		[Expose]
		public Dictionary<string, int> Scores = new() { [ "default" ] = 7 };

		[Expose]
		public Dictionary<string, string> Labels = new();

		[Expose]
		public List<bool> Flags = new();

		[ExposeAs( "Samples" )]
		public double[] Samples = [ 1.5, 2.5 ];

		[Expose]
		public List<List<int>> Nested = new();

		public List<int> Hidden = new();

		public static Dictionary<string, int>? SeenScores;
		public static Dictionary<string, string>? SeenLabels;
		public static List<bool>? SeenFlags;

		public override void Awake()
		{
			SeenScores = Scores;
			SeenLabels = Labels;
			SeenFlags = Flags;
		}
	}

	public sealed class CNestedBindingProbe : CScriptComponent
	{
		public sealed class FLeaf
		{
			public int Limit = 7;
		}

		public sealed class FSettings
		{
			public string Label = "default";
			public FLeaf Child = new();
			public List<FLeaf> Items = new();
			public Dictionary<string, FLeaf> Entries = new();
			public FLeaf? Optional = new();
		}

		[Expose]
		public FSettings Settings = new();
		public static FSettings? Seen;

		public override void Awake() => Seen = Settings;
	}

	public sealed class CNestedSnapshotProbe : CScriptComponent
	{
		public sealed class FSettings
		{
			public FSettings? Child;
			public List<int> Counts = new() { 7 };
			public bool Enabled = true;
			public int Getter => throw new InvalidOperationException();
		}

		[Expose]
		public FSettings Settings = new() { Child = new() };
		public static FSettings? Seen;
		public override void Awake() => Seen = Settings;
	}

	/// <summary>The host the TypeScript runtime drives (Core/Source/Engine/Scripting): commands in, results out.</summary>
	public class ScriptHostTests
	{
		[Fact]
		public void ComponentDisplayNameKeepsTheManagedClassName()
		{
			Assert.Equal( "Spin Driver", typeof( Spinner ).GetCustomAttribute<ShowAsAttribute>()?.Name );
			Assert.Equal( "Spinner", typeof( Spinner ).Name );
		}

		private static CSScriptHost NewHostInternal()
		{
			Spinner.Calls.Clear();
			CSScriptHost host = new CSScriptHost();
			host.Registry.Register( typeof( ScriptHostTests ).Assembly );
			return host;
		}

		private static FScriptResults RunInternal( CSScriptHost host, CSScriptCommandWriter commands ) => FScriptResults.Read( host.Run( commands.ToAreas() ) );

		[Theory]
		[InlineData( true )]
		[InlineData( false )]
		public void BindsNestedManagedObjectsBeforeAwake( bool valid )
		{
			CSScriptHost host = NewHostInternal();
			CNestedBindingProbe.Seen = null;
			var settings = new Dictionary<string, object?>
			{
				[ "Child" ] = new Dictionary<string, object?> { [ "Limit" ] = valid ? 3.0 : "invalid" },
				[ "Items" ] = new List<object?> { new Dictionary<string, object?> { [ "Limit" ] = 11.0 } },
				[ "Entries" ] = new Dictionary<string, object?> { [ "key" ] = new Dictionary<string, object?>() },
				[ "Optional" ] = null,
			};
			var result = RunInternal( host, new CSScriptCommandWriter()
				.Create( 1, 10, "Probe", nameof( CNestedBindingProbe ), new Dictionary<string, object?> { [ "Settings" ] = settings } )
				.Lifecycle( 1, Lifecycle.Awake ) );

			var seen = Assert.IsType<CNestedBindingProbe.FSettings>( CNestedBindingProbe.Seen );
			Assert.Equal( "default", seen.Label );
			if ( valid )
			{
				Assert.Empty( result.Errors );
				Assert.Equal( 3, seen.Child.Limit );
				Assert.Equal( 11, Assert.Single( seen.Items ).Limit );
				Assert.Equal( 7, seen.Entries[ "key" ].Limit );
				Assert.Null( seen.Optional );
			}
			else
			{
				Assert.Equal( 1, Assert.Single( result.Errors ).Component );
				Assert.Equal( 7, seen.Child.Limit );
				Assert.Empty( seen.Items );
				Assert.Empty( seen.Entries );
				Assert.NotNull( seen.Optional );
			}
		}

		[Theory]
		[InlineData( "authored" )]
		[InlineData( "empty" )]
		[InlineData( "missing" )]
		[InlineData( "invalid" )]
		public void BindsPrimitiveCollectionsBeforeAwake( string scenario )
		{
			CSScriptHost host = NewHostInternal();
			CCollectionBindingProbe.SeenScores = null;
			CCollectionBindingProbe.SeenLabels = null;
			CCollectionBindingProbe.SeenFlags = null;
			Dictionary<string, object?> fields = new();
			if ( scenario != "missing" )
			{
				fields[ "Scores" ] = scenario == "empty" ? new Dictionary<string, object?>()
					: new Dictionary<string, object?> { [ "level" ] = scenario == "invalid" ? "bad" : 42.0 };
			}
			if ( scenario == "authored" )
			{
				fields[ "Labels" ] = new Dictionary<string, object?> { [ "level" ] = "42" };
				fields[ "Flags" ] = new List<object?> { false, true };
			}

			var results = RunInternal( host, new CSScriptCommandWriter()
				.Create( 1, 10, "Probe", nameof( CCollectionBindingProbe ), fields )
				.Lifecycle( 1, Lifecycle.Awake ) );

			var scores = Assert.IsType<Dictionary<string, int>>( CCollectionBindingProbe.SeenScores );
			if ( scenario == "invalid" ) Assert.Equal( 1, Assert.Single( results.Errors ).Component );
			else Assert.Empty( results.Errors );
			if ( scenario == "empty" ) Assert.Empty( scores );
			else if ( scenario == "authored" ) Assert.Equal( 42, scores[ "level" ] );
			else Assert.Equal( 7, scores[ "default" ] );
			if ( scenario == "authored" )
			{
				Assert.Equal( "42", CCollectionBindingProbe.SeenLabels![ "level" ] );
				Assert.Equal( new[] { false, true }, CCollectionBindingProbe.SeenFlags );
			}
		}

		[Fact]
		public void ReadsBoundedDetachedNestedObjectsOnLiveComponents()
		{
			CSScriptHost host = NewHostInternal();
			RunInternal( host, new CSScriptCommandWriter()
				.Create( 1, 10, "Probe", nameof( CNestedSnapshotProbe ), new Dictionary<string, object?>() )
				.Lifecycle( 1, Lifecycle.Awake ) );

			string? snapshot = host.ReadInspectorCollection( 1, "Settings" );
			var settings = Assert.IsType<CNestedSnapshotProbe.FSettings>( CNestedSnapshotProbe.Seen );
			settings.Child!.Counts[ 0 ] = 42;
			Assert.Equal( """{"Child":{"Child":null,"Counts":[7],"Enabled":true},"Counts":[7],"Enabled":true}""", snapshot );
			Assert.Contains( "[42]", host.ReadInspectorCollection( 1, "Settings" ) );
			settings.Child.Child = settings;
			Assert.Null( host.ReadInspectorCollection( 1, "Settings" ) );
			settings.Child.Child = null;
			settings.Counts.AddRange( new int[ 250 ] );
			Assert.Null( host.ReadInspectorCollection( 1, "Settings" ) );
		}

		[Fact]
		public void ReadsBoundedDetachedPrimitiveCollectionsOnLiveComponents()
		{
			CSScriptHost host = NewHostInternal();
			RunInternal( host, new CSScriptCommandWriter()
				.Create( 1, 10, "Probe", nameof( CCollectionBindingProbe ), new Dictionary<string, object?>() )
				.Lifecycle( 1, Lifecycle.Awake ) );

			string? snapshot = host.ReadInspectorCollection( 1, "Scores" );
			CCollectionBindingProbe.SeenScores![ "default" ] = 42;
			Assert.Equal( "{\"default\":7}", snapshot );
			Assert.Equal( "{\"default\":42}", host.ReadInspectorCollection( 1, "Scores" ) );
			Assert.Equal( "false", host.ReadInspectorCollection( 1, "LiveFlag" ) );
			Assert.Equal( "\"running\"", host.ReadInspectorCollection( 1, "LiveText" ) );
			((CCollectionBindingProbe)host.Components[ 1 ]).LiveText = new string( 'x', 4097 );
			Assert.Null( host.ReadInspectorCollection( 1, "LiveText" ) );
			Assert.Equal( "[1.5,2.5]", host.ReadInspectorCollection( 1, "Samples" ) );
			Assert.Equal( "[]", host.ReadInspectorCollection( 1, "Flags" ) );
			Assert.Null( host.ReadInspectorCollection( 1, "Nested" ) );
			Assert.Null( host.ReadInspectorCollection( 1, "Hidden" ) );
			CCollectionBindingProbe.SeenLabels![ "oversized" ] = new string( 'a', 4097 );
			Assert.Null( host.ReadInspectorCollection( 1, "Labels" ) );
			CCollectionBindingProbe.SeenFlags!.AddRange( new bool[ 256 ] );
			Assert.Null( host.ReadInspectorCollection( 1, "Flags" ) );
			RunInternal( host, new CSScriptCommandWriter().Destroy( 1 ) );
			Assert.Null( host.ReadInspectorCollection( 1, "Scores" ) );
		}

		[Theory]
		[InlineData( true )]
		[InlineData( false )]
		public void BindsExposedVectorAxesBeforeAwake( bool authored )
		{
			CSScriptHost host = NewHostInternal();
			var fields = new Dictionary<string, object?>
			{
				[ "Offset" ] = new Dictionary<string, object?> { [ "x" ] = 1.5, [ "y" ] = -2.0 },
				[ "Direction" ] = new Dictionary<string, object?> { [ "X" ] = -3.0, [ "Y" ] = 4.5, [ "Z" ] = 6.0 },
			};
			var result = RunInternal( host, new CSScriptCommandWriter()
				.Create( 1, 10, "Wheel", nameof( Spinner ), authored ? fields : new Dictionary<string, object?>() )
				.Lifecycle( 1, Lifecycle.Awake ) );
			Assert.Empty( result.Errors );
			Assert.Equal( authored
				? (new Vector2( 1.5f, -2 ), new Vector3( -3, 4.5f, 6 ))
				: (new Vector2( 9, 8 ), new Vector3( 7, 6, 5 )), Spinner.SeenVectors );
			Assert.Equal( authored ? "{\"X\":1.5,\"Y\":-2}" : "{\"X\":9,\"Y\":8}",
				host.ReadInspectorCollection( 1, "Offset" ) );
			Assert.Equal( authored ? "{\"X\":-3,\"Y\":4.5,\"Z\":6}" : "{\"X\":7,\"Y\":6,\"Z\":5}",
				host.ReadInspectorCollection( 1, "Direction" ) );
			Assert.Null( host.ReadInspectorCollection( 1, "InvalidOffset" ) );
			Assert.Equal( "4", host.ReadInspectorCollection( 1, "Count" ) );
			Assert.Null( host.ReadInspectorCollection( 1, "InvalidNumber" ) );
		}

		[Fact]
		public void ReadsOnlyExposedEnumFieldsOnLiveComponents()
		{
			CSScriptHost host = NewHostInternal();
			RunInternal( host, new CSScriptCommandWriter().Create( 1, 10, "Wheel", "Spinner",
				new Dictionary<string, object?> { [ "Mode" ] = "Running" } ) );
			Assert.Equal( "Running", host.ReadInspectorEnum( 1, "Mode" ) );
			Assert.Null( host.ReadInspectorEnum( 1, "HiddenMode" ) );
			Assert.Null( host.ReadInspectorEnum( 1, "UnsafeMode" ) );
			RunInternal( host, new CSScriptCommandWriter().Destroy( 1 ) );
			Assert.Null( host.ReadInspectorEnum( 1, "Mode" ) );
		}

		[Fact]
		public void RunsAHookTheFastWayAndSaysWhenThePoseAreaMoved()
		{
			CSScriptHost host = NewHostInternal();
			// one entity more than the pose area holds at first: it grows in the run
			int count = host.Bridge.Slots.PoseCapacity + 1;
			CSScriptCommandWriter commands = new CSScriptCommandWriter();
			for ( int i = 1; i <= count; i++ )
			{
				commands.Create( i, 100 + i, $"Wheel{i}", "Spinner", new Dictionary<string, object?> { [ "Speed" ] = 2.0 } ).Lifecycle( i, Lifecycle.Awake );
			}
			RunInternal( host, commands );
			double[] before = host.Bridge.Slots.Poses;
			int grew = host.RunHookFast( Hook.Update, 0.5f, 1, 2, 3, 0 );

			Assert.NotSame( before, host.Bridge.Slots.Poses );
			Assert.Equal( count | CSScriptHost.PosesMoved, grew );
			// the poses that changed at its start: the first wheel moved by its speed
			Assert.Equal( 101, host.Bridge.Slots.Poses[ 0 ] );
			Assert.Equal( 1, host.Bridge.Slots.Poses[ 1 ] );
			// room enough now: where it is stays
			Assert.Equal( count, host.RunHookFast( Hook.Update, 0.5f, 1, 2, 3, 0 ) );
		}

		[Fact]
		public void FindsTheComponentsOfAGameAssembly()
		{
			CSScriptRegistry registry = new CSScriptRegistry();
			registry.Register( typeof( ScriptHostTests ).Assembly );
			Assert.Equal( typeof( Spinner ), registry.Find( "Spinner" ) );
			Assert.Equal( typeof( Spinner ), registry.Find( "CSEngine.Scripting.Tests.Spinner" ) );
			Assert.Null( registry.Find( "NotAComponent" ) );
			Assert.Null( registry.Find( "Nothing" ) );
			Assert.Contains( "Collector", registry.Names );
		}

		[Fact]
		public void RunsTheLifecycleInTheOrderTheCommandsGiveIt()
		{
			CSScriptHost host = NewHostInternal();
			CSScriptCommandWriter commands = new CSScriptCommandWriter()
				.Create( 1, 10, "Wheel", "Spinner", new Dictionary<string, object?> { [ "Speed" ] = 2.0, [ "Label" ] = "w" } )
				.Lifecycle( 1, Lifecycle.Awake )
				.Lifecycle( 1, Lifecycle.Start )
				.Transforms( (10, new Vector3( 1, 2, 3 ), Quaternion.Identity) )
				.Hook( Hook.Update, 0.5f )
				.Hook( Hook.PhysicsUpdate, 0.02f );
			FScriptResults results = RunInternal( host, commands );

			Assert.Equal( new[] { "Awake Wheel 2 w", "Start Wheel", "Update 0.5", "Physics 0.02" }, Spinner.Calls );
			// the transform it moved goes back
			(int entity, Vector3 position, Quaternion rotation) = Assert.Single( results.Transforms );
			Assert.Equal( 10, entity );
			Assert.Equal( new Vector3( 2, 2, 3 ), position );
			Assert.Equal( Quaternion.Identity, rotation );

			// untouched transforms are not sent back
			Assert.Empty( RunInternal( host, new CSScriptCommandWriter().Hook( Hook.PhysicsUpdate, 0.02f ) ).Transforms );
		}

		[Fact]
		public void EventsInputUiEnableAndDestroy()
		{
			CSScriptHost host = NewHostInternal();
			RunInternal( host, new CSScriptCommandWriter().Create( 1, 10, "Wheel", "Spinner", null ).Lifecycle( 1, Lifecycle.Awake ) );
			Spinner.Calls.Clear();

			FScriptResults results = RunInternal( host, new CSScriptCommandWriter()
				.Event( 1, OverlapEvent.TriggerEnter, 20, "Coin" )
				.Event( 1, OverlapEvent.TriggerExit, 20, "Coin" )
				.Event( 1, OverlapEvent.CollisionEnter, 21, "Wall" )
				.Event( 1, OverlapEvent.CollisionExit, 21, "Wall" )
				.Input( new[] { "Jump", "Fire" }, new[] { "Jump" }, new Dictionary<string, double> { [ "Throttle" ] = 0.5 }, 1, 0 )
				.Hook( Hook.InputUpdate, 0.1f )
				.Hook( Hook.UIUpdate, 0.1f )
				.Enabled( 1, false )
				.Hook( Hook.Update, 0.1f ) // disabled: skipped
				.Enabled( 1, true )
				.Destroy( 1 ) );

			Assert.Equal( new[] { "TriggerEnter Coin", "TriggerExit Coin", "CollisionEnter 21", "CollisionExit 21", "Jump 0.5 <1, 0>", "Disable", "Enable", "Destroy" }, Spinner.Calls );
			Assert.Equal( "0", results.Hud[ "spin" ] );
			// a destroyed component gets nothing more
			RunInternal( host, new CSScriptCommandWriter().Hook( Hook.Update, 1 ).Destroy( 1 ) );
			Assert.Equal( 8, Spinner.Calls.Count );
		}

		[Fact]
		public void ComponentsTalkThroughTheDataStreamAndAskTheEngineForThings()
		{
			CSScriptHost host = NewHostInternal();
			RunInternal( host, new CSScriptCommandWriter()
				.Create( 1, 10, "Player", "Collector", null )
				.Lifecycle( 1, Lifecycle.Awake )
				.Lifecycle( 1, Lifecycle.Start ) );

			// TypeScript subscribed to Coin.Collected: one entry, kind 0 (announce), the tag
			SlotWriter announce = new( new SlotAreas() );
			announce.Number( 1 );
			announce.Number( 0 );
			announce.String( "Coin.Collected" );
			FScriptResults results = RunInternal( host, new CSScriptCommandWriter()
				.Stream( announce.ToBatch() )
				.Event( 1, OverlapEvent.TriggerEnter, 30, "Gold" ) );

			Collector collector = (Collector)host.Components[ 1 ];
			Assert.Equal( 5, collector.Collected ); // its own subscription, synchronously
			Assert.Equal( new[] { "Collected Gold" }, results.Toasts );
			Assert.Equal( new[] { 10 }, results.DestroyedEntities );
			Assert.Contains( results.Logs, log => log.Level == LogLevel.Info && log.Text.Replace( '\\', '/' ).EndsWith( "ScriptHostTests.cs(88): collected" ) );

			// and the message went to TypeScript as plain data, in the stream batch
			DataStream typescript = new DataStream();
			List<Dictionary<string, object?>> got = new();
			typescript.Subscribe<Dictionary<string, object?>>( "Coin.Collected", got.Add );
			BatchReceiver? receive = null;
			typescript.Connect( new DelegateLink( _ => { }, r => receive = r ) );
			receive!( new SlotReader( Assert.Single( results.StreamBatches ) ) );
			Assert.Equal( 5.0, got[ 0 ][ "Value" ] );
			Assert.Equal( "Gold", got[ 0 ][ "Name" ] );
		}

		[Fact]
		public void AFailingComponentIsReportedAndTheOthersRun()
		{
			CSScriptHost host = NewHostInternal();
			FScriptResults results = RunInternal( host, new CSScriptCommandWriter()
				.Create( 1, 10, "Bad", "Faulty", null )
				.Create( 2, 11, "Good", "Spinner", null )
				.Create( 3, 12, "Ghost", "NoSuchScript", null )
				.Hook( Hook.Update, 1 ) );
			Assert.Contains( "Update 1", Spinner.Calls );
			Assert.Contains( results.Errors, e => e.Component == 1
				&& e.Message.Contains( "InvalidOperationException: broken" )
				&& e.Message.Contains( "ScriptHostTests.cs:line" )
				&& e.Message.Contains( "Faulty.Update" ) );
			Assert.Contains( results.Errors, e => e.Component == 3 && e.Message.Contains( "NoSuchScript" ) );
			// an unknown command kind
			SlotAreas unknown = new();
			unknown.Numbers[ 0 ] = 1;
			unknown.Numbers[ 1 ] = 99;
			Assert.Throws<FormatException>( () => host.Run( unknown ) );
		}

		[Fact]
		public void TimeAndEntitiesAreSharedAcrossComponents()
		{
			CSScriptHost host = NewHostInternal();
			RunInternal( host, new CSScriptCommandWriter()
				.Create( 1, 10, "Wheel", "Spinner", null )
				.Create( 2, 10, "Wheel", "Collector", null )
				.Time( 12.5, 3, 7 )
				.Hook( Hook.Update, 0.25f ) );
			Spinner spinner = (Spinner)host.Components[ 1 ];
			Assert.Same( spinner.Entity, host.Components[ 2 ].Entity );
			Assert.Same( host.Components[ 2 ], spinner.Entity.GetComponent<Collector>() );
			Assert.Null( spinner.Entity.GetComponent<Faulty>() );
			Assert.Equal( 12.5, spinner.Engine.Time.Elapsed );
			Assert.Equal( 3, spinner.Engine.Time.FrameCount );
			Assert.Equal( 7, spinner.Engine.Time.PhysicsStepCount );
			Assert.Equal( 0.25f, spinner.Engine.Time.Delta );
			Assert.Same( host.Engine.World.Find( "Wheel" ), spinner.Entity );
			Assert.Null( host.Engine.World.Find( "Nobody" ) );
		}
	}
}
