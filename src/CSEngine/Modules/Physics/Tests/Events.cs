// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Numerics;
using Xunit;

namespace Physics.Tests
{
	/// <summary>
	/// Overlap events: triggers (sensors, as in Box3D) and collisions. Both must always be right: no false exits when
	/// bodies fall asleep, an exit when a body goes away, nothing missed by a fast body.
	/// </summary>
	public class Events
	{
		private const float Dt = 1 / 60f;
		private const uint All = uint.MaxValue;
		private const int GroundId = 1;
		private const int TriggerId = 2;

		private static PhysicsWorld WorldInternal()
		{
			PhysicsWorld world = new PhysicsWorld( PhysicsWorldSettings.Default );
			world.AddStatic( AtInternal( 0, -1, 0 ), world.AddBoxShape( new Vector3( 100, 2, 100 ) ), All, All, GroundId );
			return world;
		}

		private static PhysicsTransform AtInternal( float x, float y, float z ) => PhysicsTransform.FromPosition( new Vector3( x, y, z ) );

		/// <summary>
		/// The touching pairs' keys are sorted by bytes (the radix sort that replaced Array.Sort): the same order as
		/// Array.Sort for keys like packed references, for random ones, with repeats, and for none or one.
		/// </summary>
		[Fact]
		public void PairKeysSortLikeArraySort()
		{
			Random random = new Random( 7 );
			foreach ( int count in new[] { 0, 1, 2, 300, 5000 } )
			{
				ulong[] keys = new ulong[ count ];
				for ( int k = 0; k < count; k++ )
				{
					// half like packed references (a mobility in the top bits, a handle below), half anything
					keys[ k ] = k % 2 == 0
						? ( (ulong)( ( 1u << 30 ) | (uint)random.Next( 4000 ) ) << 32 ) | (uint)random.Next( 4000 )
						: (ulong)random.NextInt64();
				}
				if ( count > 1 )
				{
					keys[ count / 2 ] = keys[ 0 ]; // a repeat
				}
				ulong[] expected = (ulong[])keys.Clone();
				Array.Sort( expected );
				ulong[] scratch = new ulong[ 1 ];
				Physics.Internal.CSPhysicsContactEvents.RadixSort( keys, ref scratch, count );
				Assert.Equal( expected, keys );
			}
		}

		/// <summary>Steps `count` times and returns every event seen, in order.</summary>
		private static List<OverlapEvent> RunInternal( PhysicsWorld world, int count )
		{
			List<OverlapEvent> seen = new List<OverlapEvent>();
			for ( int i = 0; i < count; i++ )
			{
				seen.AddRange( world.Step( Dt ).ToArray() );
			}
			return seen;
		}

		/// <summary>A collision's two sides come in no particular order: the smaller owner id first.</summary>
		private static List<(int A, int B, bool Entered)> Collisions( List<OverlapEvent> events, int ownerId ) =>
			Of( events, ownerId ).Select( e => (Math.Min( e.A, e.B ), Math.Max( e.A, e.B ), e.Entered) ).ToList();

		/// <summary>The events about one owner (a trigger's have the trigger first).</summary>
		private static List<(int A, int B, bool Entered)> Of( List<OverlapEvent> events, int ownerId ) =>
			events
				.Where( e => e.OwnerIdA == ownerId || e.OwnerIdB == ownerId )
				.Select( e => (e.OwnerIdA, e.OwnerIdB, e.Entered) )
				.ToList();

		[Fact]
		public void ABodyFallsThroughATriggerAndRestsInsideItWithoutAFalseExitWhenItSleeps()
		{
			using PhysicsWorld world = WorldInternal();
			world.AddStatic( AtInternal( 0, 2, 0 ), world.AddBoxShape( new Vector3( 4, 4, 4 ) ), All, All, TriggerId, PhysicsObjectKind.Trigger );
			BodyHandle ball = world.AddDynamicBody( AtInternal( 0, 8, 0 ), world.AddSphereShape( 0.5f ), 1, All, All, 10 );

			List<OverlapEvent> events = RunInternal( world, 600 );

			Assert.False( world.GetAwakeState( ball ) );
			Assert.InRange( world.GetBodyPose( ball ).Position.Y, 0.45f, 0.55f );
			Assert.Equal( [ (TriggerId, 10, true) ], Of( events, TriggerId ) );

			world.RemoveBody( ball );
			Assert.Equal( [ (TriggerId, 10, false) ], Of( RunInternal( world, 1 ), TriggerId ) );
		}

		[Fact]
		public void LeavingATriggerExitsIt()
		{
			using PhysicsWorld world = WorldInternal();
			world.AddStatic( AtInternal( 0, 5, 0 ), world.AddBoxShape( new Vector3( 4, 2, 4 ) ), All, All, TriggerId, PhysicsObjectKind.Trigger );
			world.AddDynamicBody( AtInternal( 0, 9, 0 ), world.AddSphereShape( 0.5f ), 1, All, All, 10 );

			Assert.Equal( [ (TriggerId, 10, true), (TriggerId, 10, false) ], Of( RunInternal( world, 120 ), TriggerId ) );
		}

		[Fact]
		public void AMovingTriggerFindsASleepingBody()
		{
			using PhysicsWorld world = WorldInternal();
			BodyHandle box = world.AddDynamicBody( AtInternal( 5, 0.5f, 0 ), world.AddBoxShape( Vector3.One ), 1, All, All, 10 );
			BodyHandle zone = world.AddKinematicBody( AtInternal( -5, 1, 0 ), world.AddBoxShape( new Vector3( 2, 2, 2 ) ), All, All, TriggerId, PhysicsObjectKind.Trigger );
			RunInternal( world, 300 );
			Assert.False( world.GetAwakeState( box ) );

			world.SetBodyPose( zone, AtInternal( 5, 1, 0 ) );
			Assert.Equal( [ (TriggerId, 10, true) ], Of( RunInternal( world, 1 ), TriggerId ) );
			Assert.False( world.GetAwakeState( box ) );
		}

		[Fact]
		public void AFastBodyThatCrossesAThinTriggerInOneStepEntersAndExitsIt()
		{
			using PhysicsWorld world = WorldInternal();
			world.AddStatic( AtInternal( 0, 5, -30 ), world.AddBoxShape( new Vector3( 10, 10, 0.1f ) ), All, All, TriggerId, PhysicsObjectKind.Trigger );
			BodyHandle bullet = world.AddDynamicBody( AtInternal( 0, 5, -20 ), world.AddSphereShape( 0.1f ), 0.1f, All, All, 10, PhysicsObjectKind.Projectile, continuousDetection: true );
			world.SetLinearVelocity( bullet, new Vector3( 0, 0, -600 ) );

			Assert.Equal( [ (TriggerId, 10, true), (TriggerId, 10, false) ], Of( RunInternal( world, 3 ), TriggerId ) );
		}

		[Fact]
		public void RemovingATriggerExitsEverythingInIt()
		{
			using PhysicsWorld world = WorldInternal();
			StaticHandle zone = world.AddStatic( AtInternal( 0, 2, 0 ), world.AddBoxShape( new Vector3( 4, 4, 4 ) ), All, All, TriggerId, PhysicsObjectKind.Trigger );
			world.AddDynamicBody( AtInternal( 0, 0.5f, 0 ), world.AddBoxShape( Vector3.One ), 1, All, All, 10 );
			RunInternal( world, 5 );

			world.RemoveStatic( zone );
			Assert.Equal( [ (TriggerId, 10, false) ], Of( RunInternal( world, 1 ), TriggerId ) );
		}

		[Fact]
		public void TriggersRespectLayersAndSeeNeitherStaticsNorOtherTriggers()
		{
			using PhysicsWorld world = WorldInternal();
			world.AddStatic( AtInternal( 0, 2, 0 ), world.AddBoxShape( new Vector3( 6, 4, 6 ) ), 1, 2, TriggerId, PhysicsObjectKind.Trigger );
			world.AddDynamicBody( AtInternal( -1, 0.5f, 0 ), world.AddBoxShape( Vector3.One ), 1, 2, All, 10 );
			world.AddDynamicBody( AtInternal( 1, 0.5f, 0 ), world.AddBoxShape( Vector3.One ), 1, 4, All, 11 );
			world.AddStatic( AtInternal( 0, 1, 2 ), world.AddBoxShape( Vector3.One ), All, All, 12 );
			world.AddStatic( AtInternal( 0, 1, -2 ), world.AddBoxShape( Vector3.One ), All, All, 13, PhysicsObjectKind.Trigger );

			Assert.Equal( [ (TriggerId, 10, true) ], Of( RunInternal( world, 5 ), TriggerId ) );
		}

		[Fact]
		public void ATriggerNeverPushesAnything()
		{
			using PhysicsWorld world = WorldInternal();
			world.AddStatic( AtInternal( 0, 2, 0 ), world.AddBoxShape( new Vector3( 4, 4, 4 ) ), All, All, TriggerId, PhysicsObjectKind.Trigger );
			BodyHandle box = world.AddDynamicBody( AtInternal( 0, 2, 0 ), world.AddBoxShape( Vector3.One ), 1, All, All, 10 );
			RunInternal( world, 120 );
			Assert.InRange( world.GetBodyPose( box ).Position.Y, 0.45f, 0.55f );
			Assert.InRange( world.GetBodyPose( box ).Position.X, -0.01f, 0.01f );
		}

		[Fact]
		public void ACollisionEntersOnceAndDoesNotExitWhenTheBodiesFallAsleep()
		{
			using PhysicsWorld world = WorldInternal();
			BodyHandle box = world.AddDynamicBody( AtInternal( 0, 1, 0 ), world.AddBoxShape( Vector3.One ), 1, All, All, 10 );

			List<OverlapEvent> events = RunInternal( world, 600 );

			Assert.False( world.GetAwakeState( box ) );
			Assert.Equal( [ (GroundId, 10, true) ], Collisions( events, 10 ) );

			world.RemoveBody( box );
			Assert.Equal( [ (GroundId, 10, false) ], Collisions( RunInternal( world, 1 ), 10 ) );
		}

		[Fact]
		public void AHandleReusedForANewBodyEndsTheOldBodysOverlapsAndStartsItsOwn()
		{
			using PhysicsWorld world = WorldInternal();
			world.AddStatic( AtInternal( 0, 2, 0 ), world.AddBoxShape( new Vector3( 4, 4, 4 ) ), All, All, TriggerId, PhysicsObjectKind.Trigger );
			ShapeHandle cube = world.AddBoxShape( Vector3.One );
			BodyHandle first = world.AddDynamicBody( AtInternal( 0, 0.5f, 0 ), cube, 1, All, All, 10 );
			RunInternal( world, 2 );

			world.RemoveBody( first );
			BodyHandle second = world.AddDynamicBody( AtInternal( 0, 0.5f, 0 ), cube, 1, All, All, 11 );
			Assert.Equal( first.Value, second.Value );
			List<(int A, int B, bool Entered)> events = Of( RunInternal( world, 1 ), TriggerId );
			Assert.Contains( (TriggerId, 10, false), events );
			Assert.Contains( (TriggerId, 11, true), events );
		}

		[Fact]
		public void ATriggerIsItsShapeNotItsBoundingBox()
		{
			using PhysicsWorld world = WorldInternal();
			// A thin slab turned 45 degrees: its bounding box covers the corner where the box rests, the slab doesn't.
			Quaternion turn = Quaternion.CreateFromAxisAngle( Vector3.UnitY, MathF.PI / 4 );
			world.AddStatic( new PhysicsTransform( new Vector3( 0, 2, 0 ), turn ), world.AddBoxShape( new Vector3( 10, 4, 0.5f ) ), All, All, TriggerId, PhysicsObjectKind.Trigger );
			world.AddDynamicBody( AtInternal( 3, 0.5f, 3 ), world.AddBoxShape( Vector3.One ), 1, All, All, 10 );
			world.AddDynamicBody( AtInternal( 2, 0.5f, -2 ), world.AddBoxShape( Vector3.One ), 1, All, All, 11 );

			Assert.Equal( [ (TriggerId, 11, true) ], Of( RunInternal( world, 5 ), TriggerId ) );
		}

		[Fact]
		public void EveryShapeVisitsAndAMeshCanBeATrigger()
		{
			using PhysicsWorld world = WorldInternal();
			Vector3[] quad =
			[
				new Vector3( -5, 0.2f, -5 ), new Vector3( 5, 0.2f, -5 ), new Vector3( 5, 0.2f, 5 ),
				new Vector3( -5, 0.2f, -5 ), new Vector3( 5, 0.2f, 5 ), new Vector3( -5, 0.2f, 5 ),
			];
			world.AddStatic( AtInternal( 0, 0, 0 ), world.AddTriangleMeshShape( quad, Vector3.One ), All, All, TriggerId, PhysicsObjectKind.Trigger );
			world.AddDynamicBody( AtInternal( -4, 0.5f, 0 ), world.AddSphereShape( 0.5f ), 1, All, All, 10 );
			world.AddDynamicBody( AtInternal( -2, 1f, 0 ), world.AddCapsuleShape( 0.5f, 1 ), 1, All, All, 11 );
			world.AddDynamicBody( AtInternal( 0, 0.5f, 0 ), world.AddCylinderShape( 0.5f, 1 ), 1, All, All, 12 );
			Vector3[] cube = [new( -0.5f, -0.5f, -0.5f ), new( 0.5f, -0.5f, -0.5f ), new( -0.5f, 0.5f, -0.5f ), new( 0.5f, 0.5f, -0.5f ),
				new( -0.5f, -0.5f, 0.5f ), new( 0.5f, -0.5f, 0.5f ), new( -0.5f, 0.5f, 0.5f ), new( 0.5f, 0.5f, 0.5f )];
			world.AddDynamicBody( AtInternal( 2, 0.5f, 0 ), world.AddConvexHullShape( cube, 1, out _ ), 1, All, All, 13 );
			// Too high to touch the mesh.
			world.AddDynamicBody( AtInternal( 4, 3, 0 ), world.AddBoxShape( Vector3.One ), 1, All, All, 14 );

			List<(int A, int B, bool Entered)> events = Of( RunInternal( world, 2 ), TriggerId );
			Assert.Equal( [ 10, 11, 12, 13 ], events.Where( e => e.Entered ).Select( e => e.B ).Order().ToList() );
		}

		[Fact]
		public void AKinematicBodyMovedIntoATriggerEntersIt()
		{
			using PhysicsWorld world = WorldInternal();
			world.AddStatic( AtInternal( 0, 1, 0 ), world.AddBoxShape( new Vector3( 2, 2, 2 ) ), All, All, TriggerId, PhysicsObjectKind.Trigger );
			BodyHandle character = world.AddKinematicBody( AtInternal( 10, 1, 0 ), world.AddCapsuleShape( 0.4f, 1 ), All, All, 10, PhysicsObjectKind.Character );
			Assert.Empty( Of( RunInternal( world, 2 ), TriggerId ) );

			world.SetBodyPose( character, AtInternal( 0, 1, 0 ) );
			Assert.Equal( [ (TriggerId, 10, true) ], Of( RunInternal( world, 1 ), TriggerId ) );
		}

		[Fact]
		public void SteppingASettledWorldAllocatesNothing()
		{
			using PhysicsWorld world = WorldInternal();
			world.AddStatic( AtInternal( 0, 2, 0 ), world.AddBoxShape( new Vector3( 4, 4, 4 ) ), All, All, TriggerId, PhysicsObjectKind.Trigger );
			ShapeHandle cube = world.AddBoxShape( Vector3.One );
			for ( int i = 0; i < 20; i++ )
			{
				world.AddDynamicBody( AtInternal( ( i % 5 ) * 1.5f - 3, 0.5f + ( i / 5 ) * 1.1f, 0 ), cube, 1, All, All, 100 + i );
			}
			world.Step( Dt );
			RunInternal( world, 120 );

			long before = GC.GetAllocatedBytesForCurrentThread();
			for ( int i = 0; i < 60; i++ )
			{
				world.Step( Dt );
			}
			Assert.Equal( 0, GC.GetAllocatedBytesForCurrentThread() - before );
		}
	}
}