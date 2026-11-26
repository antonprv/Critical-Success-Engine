// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System;
using System.Collections.Generic;
using System.Numerics;
using Xunit;
using Xunit.Abstractions;

namespace Physics.Tests
{
	/// <summary>
	/// The perf suite's physics-stress scene in small: a block shuttling at 18 m/s and turning round at once, and a paddle
	/// spinning at 6.5 rad/s, through a field of balls. No ball may end up inside them, and none may fly off with a burst.
	/// </summary>
	public class KinematicStress
	{
		private const uint All = uint.MaxValue;
		private const float Dt = 1 / 60f;
		private const float Radius = 0.25f;
		private const float ShuttleSpeed = 18;
		private const float ShuttleReach = 6;
		private static readonly Vector3 _shuttleSize = new Vector3( 2, 1.5f, 2 );

		private readonly ITestOutputHelper _output;

		public KinematicStress( ITestOutputHelper output )
		{
			_output = output;
		}

		/// <summary>Where the shuttle is at a time: to and fro along X, turning round at once at either end.</summary>
		private static float ShuttleXInternal( double time )
		{
			double period = 4 * ShuttleReach / ShuttleSpeed;
			double phase = time % period / period; // 0..1
			double distance = phase * 4 * ShuttleReach; // along the path out and back
			return (float)( distance < 2 * ShuttleReach ? distance - ShuttleReach : 3 * ShuttleReach - distance );
		}

		private static PhysicsWorld WorldInternal( List<BodyHandle> balls, out BodyHandle shuttle )
		{
			PhysicsWorld world = new PhysicsWorld( PhysicsWorldSettings.Default );
			world.AddStatic( PhysicsTransform.FromPosition( new Vector3( 0, -0.5f, 0 ) ), world.AddBoxShape( new Vector3( 40, 1, 40 ) ), All, All, 1 );
			ShapeHandle ball = world.AddSphereShape( Radius );
			int id = 10;
			for ( int x = 0; x < 24; x++ )
			{
				for ( int z = 0; z < 5; z++ )
				{
					// (clear of where the shuttle starts, x = -6)
					Vector3 at = new Vector3( -4.5f + x * 0.45f, Radius, -1.1f + z * 0.55f );
					balls.Add( world.AddDynamicBody( PhysicsTransform.FromPosition( at ), ball, 1, All, All, id++ ) );
				}
			}
			shuttle = world.AddKinematicBody( PhysicsTransform.FromPosition( new Vector3( ShuttleXInternal( 0 ), 0.75f, 0 ) ), world.AddBoxShape( _shuttleSize ), All, All, 2 );
			return world;
		}

		/// <summary>The deepest a ball's centre is inside the shuttle (0: none inside), and the fastest ball.</summary>
		private static (float Depth, float Speed) Measure( PhysicsWorld world, List<BodyHandle> balls, BodyHandle shuttle )
		{
			Vector3 center = world.GetBodyPose( shuttle ).Position;
			Vector3 half = _shuttleSize / 2;
			float depth = 0;
			float speed = 0;
			foreach ( BodyHandle ball in balls )
			{
				Vector3 local = Vector3.Abs( world.GetBodyPose( ball ).Position - center );
				Vector3 inside = half - local;
				if ( inside.X > 0 && inside.Y > 0 && inside.Z > 0 )
				{
					depth = Math.Max( depth, Math.Min( inside.X, Math.Min( inside.Y, inside.Z ) ) );
				}
				speed = Math.Max( speed, world.GetLinearVelocity( ball ).Length() );
			}
			return (depth, speed);
		}

		/// <summary>
		/// Drives the shuttle the way the engine did before (Core/Source/Workers/Physics/PhysicsWorld.ts,
		/// ApplyKinematicPoses): the game logic sends the pose it has when it handles a step, the commands reach the
		/// physics out of step with it - sometimes none before a step, sometimes two (the later wins) - and the physics
		/// sets velocity = (sent pose - last sent pose) / step, then teleports the body to the sent pose. When two
		/// arrive before one step the body is given two steps' travel as one step's velocity: what it hits flies off
		/// at twice its speed.
		/// </summary>
		[Fact]
		public void TheOldWayOfDrivingKinematicsFlingsBalls()
		{
			List<BodyHandle> balls = new List<BodyHandle>();
			using PhysicsWorld world = WorldInternal( balls, out BodyHandle shuttle );
			int[] arrivals = { 1, 0, 2, 1, 1, 0, 2 }; // commands that reach the physics before each step
			float lastSent = ShuttleXInternal( 0 );
			double logicTime = 0;
			float worstDepth = 0;
			float worstSpeed = 0;
			for ( int step = 0; step < 600; step++ )
			{
				int arrived = arrivals[ step % arrivals.Length ];
				if ( arrived > 0 )
				{
					logicTime += arrived * Dt;
					float sent = ShuttleXInternal( logicTime );
					world.SetLinearVelocity( shuttle, new Vector3( ( sent - lastSent ) / Dt, 0, 0 ) );
					world.SetBodyPose( shuttle, PhysicsTransform.FromPosition( new Vector3( sent, 0.75f, 0 ) ) );
					lastSent = sent;
				}
				world.Step( Dt );
				(float depth, float speed) = Measure( world, balls, shuttle );
				worstDepth = Math.Max( worstDepth, depth );
				worstSpeed = Math.Max( worstSpeed, speed );
			}
			_output.WriteLine( $"old way: deepest ball {worstDepth:F3} m inside, fastest ball {worstSpeed:F1} m/s" );
			// two commands before one step: the velocity of two steps' travel in one - the balls it hits fly off at
			// twice the shuttle's speed ("the balls are scattered by impulses")
			Assert.True( worstSpeed > 1.6f * ShuttleSpeed, $"the old way was expected to fling balls (fastest {worstSpeed} m/s)" );
		}

		/// <summary>
		/// The same commands, out of step the same way, as targets (SetKinematicTarget): the shuttle moves to each one
		/// through a step, taking one a step - no ball gets in, none flies off faster than a shuttle turning round can
		/// throw it.
		/// </summary>
		[Fact]
		public void AShuttleDrivenByTargetsPushesTheBallsAside()
		{
			List<BodyHandle> balls = new List<BodyHandle>();
			using PhysicsWorld world = WorldInternal( balls, out BodyHandle shuttle );
			int[] arrivals = { 1, 0, 2, 1, 1, 0, 2 };
			int sent = 0;
			float worstDepth = 0;
			float worstSpeed = 0;
			for ( int step = 0; step < 600; step++ )
			{
				for ( int i = 0; i < arrivals[ step % arrivals.Length ]; i++ )
				{
					sent++;
					world.SetKinematicTarget( shuttle, PhysicsTransform.FromPosition( new Vector3( ShuttleXInternal( sent * Dt ), 0.75f, 0 ) ) );
				}
				world.Step( Dt );
				(float depth, float speed) = Measure( world, balls, shuttle );
				worstDepth = Math.Max( worstDepth, depth );
				worstSpeed = Math.Max( worstSpeed, speed );
			}
			_output.WriteLine( $"targets: deepest ball {worstDepth:F3} m inside, fastest ball {worstSpeed:F1} m/s" );
			Assert.True( worstDepth < 0.02f, $"a ball got {worstDepth} m into the shuttle" );
			Assert.True( worstSpeed < 1.3f * ShuttleSpeed, $"a ball flew off at {worstSpeed} m/s" );
		}

		/// <summary>
		/// A paddle 8 m long spinning at 6.5 rad/s (26 m/s at its tips) over the balls, driven by targets: no ball is
		/// left inside the paddle, and the balls it sweeps are moved.
		/// </summary>
		[Fact]
		public void ASpinningPaddleDrivenByTargetsSweepsTheBalls()
		{
			List<BodyHandle> balls = new List<BodyHandle>();
			using PhysicsWorld world = WorldInternal( balls, out BodyHandle shuttle );
			world.RemoveBody( shuttle );
			Vector3 size = new Vector3( 8, 1.5f, 0.5f );
			Vector3 pivot = new Vector3( 0, 0.75f, 0 );
			BodyHandle paddle = world.AddKinematicBody( PhysicsTransform.FromPosition( pivot ), world.AddBoxShape( size ), All, All, 3 );
			// none where the paddle starts
			foreach ( BodyHandle ball in balls.FindAll( ball => Math.Abs( world.GetBodyPose( ball ).Position.Z ) < 0.6f && Math.Abs( world.GetBodyPose( ball ).Position.X ) < 4.4f ) )
			{
				world.RemoveBody( ball );
				balls.Remove( ball );
			}
			Vector3[] before = balls.ConvertAll( ball => world.GetBodyPose( ball ).Position ).ToArray();
			float worstDepth = 0;
			for ( int step = 1; step <= 240; step++ )
			{
				Quaternion turn = Quaternion.CreateFromAxisAngle( Vector3.UnitY, 6.5f * step * Dt );
				world.SetKinematicTarget( paddle, new PhysicsTransform( pivot, turn ) );
				world.Step( Dt );
				PhysicsTransform pose = world.GetBodyPose( paddle );
				foreach ( BodyHandle ball in balls )
				{
					Vector3 local = Vector3.Transform( world.GetBodyPose( ball ).Position - pose.Position, Quaternion.Conjugate( pose.Orientation ) );
					Vector3 inside = size / 2 - Vector3.Abs( local );
					if ( inside.X > 0 && inside.Y > 0 && inside.Z > 0 )
					{
						worstDepth = Math.Max( worstDepth, Math.Min( inside.X, Math.Min( inside.Y, inside.Z ) ) );
					}
				}
			}
			int moved = 0;
			for ( int i = 0; i < balls.Count; i++ )
			{
				if ( Vector3.Distance( world.GetBodyPose( balls[ i ] ).Position, before[ i ] ) > 0.5f )
				{
					moved++;
				}
			}
			_output.WriteLine( $"paddle: deepest ball {worstDepth:F3} m inside, {moved} of {balls.Count} balls moved" );
			Assert.True( worstDepth < 0.02f, $"a ball got {worstDepth} m into the paddle" );
			Assert.True( moved > balls.Count / 2, $"only {moved} of {balls.Count} balls were moved" );
		}

		/// <summary>A kinematic body without new targets goes on a few steps (a late command), then stops.</summary>
		[Fact]
		public void AKinematicBodyWithoutNewTargetsCoastsThenStops()
		{
			using PhysicsWorld world = WorldInternal( new List<BodyHandle>(), out BodyHandle shuttle );
			float start = world.GetBodyPose( shuttle ).Position.X;
			world.SetKinematicTarget( shuttle, PhysicsTransform.FromPosition( new Vector3( start + 0.1f, 0.75f, 0 ) ) );
			world.Step( Dt );
			Assert.Equal( start + 0.1f, world.GetBodyPose( shuttle ).Position.X, 3 );
			for ( int i = 0; i < 10; i++ )
			{
				world.Step( Dt );
			}
			// three more steps at 6 m/s, then still
			Assert.Equal( start + 0.4f, world.GetBodyPose( shuttle ).Position.X, 3 );
			Assert.Equal( Vector3.Zero, world.GetLinearVelocity( shuttle ) );
		}
	}
}