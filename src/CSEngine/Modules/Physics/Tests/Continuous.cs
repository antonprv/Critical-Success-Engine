// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System;
using System.Collections.Generic;
using System.Numerics;
using Xunit;

namespace Physics.Tests
{
	/// <summary>
	/// Continuous collision after the solver (CSPhysics.ContinuousCollision, after Box3D): every dynamic body is protected
	/// without a flag, slow bodies cost nothing, bullets also stop at moving bodies, sensors are crossed.
	/// </summary>
	public class Continuous
	{
		private const uint All = uint.MaxValue;
		private const float Dt = 1 / 60f;

		private static PhysicsTransform AtInternal( float x, float y, float z ) => PhysicsTransform.FromPosition( new Vector3( x, y, z ) );

		private static PhysicsWorld WorldInternal()
		{
			PhysicsWorld world = new PhysicsWorld( new PhysicsWorldSettings( Vector3.Zero ) );
			return world;
		}

		[Fact]
		public void ABallAt50MetresASecondDoesNotPassAThinWallWithoutAnyFlag()
		{
			using PhysicsWorld world = WorldInternal();
			world.AddStatic( AtInternal( 0, 0, -5 ), world.AddBoxShape( new Vector3( 4, 4, 0.1f ) ), All, All, 1 );
			BodyHandle ball = world.AddDynamicBody( AtInternal( 0, 0, 0 ), world.AddSphereShape( 0.1f ), 1, All, All, 2 );
			world.SetLinearVelocity( ball, new Vector3( 0, 0, -50 ) );
			for ( int i = 0; i < 30; i++ )
			{
				world.Step( Dt );
			}
			Assert.True( world.GetBodyPose( ball ).Position.Z > -5, $"the ball passed the wall: z = {world.GetBodyPose( ball ).Position.Z}" );
		}

		[Fact]
		public void SlowBodiesAreNotFastAndCostNoSweep()
		{
			using PhysicsWorld world = new PhysicsWorld( PhysicsWorldSettings.Default );
			world.AddStatic( AtInternal( 0, -1, 0 ), world.AddBoxShape( new Vector3( 50, 2, 50 ) ), All, All, 1 );
			ShapeHandle ball = world.AddSphereShape( 0.3f );
			for ( int i = 0; i < 50; i++ )
			{
				world.AddDynamicBody( AtInternal( ( i % 10 ) - 5, 0.3f + ( i / 10 ) * 0.7f, 0 ), ball, 1, All, All, 10 + i );
			}
			int fast = 0;
			for ( int i = 0; i < 120; i++ )
			{
				world.Step( Dt );
				fast += world.ContinuousFastBodies;
			}
			// falling 0.7 m at most: a 0.3 m ball never moves half its size in a step
			Assert.Equal( 0, fast );
		}

		[Fact]
		public void ABulletStopsAtAThinMovingPlank()
		{
			using PhysicsWorld world = WorldInternal();
			BodyHandle plank = world.AddDynamicBody( AtInternal( 0, 0, -5 ), world.AddBoxShape( new Vector3( 4, 4, 0.05f ) ), 1000, All, All, 1 );
			BodyHandle shot = world.AddDynamicBody( AtInternal( 0, 0, 0 ), world.AddSphereShape( 0.05f ), 0.1f, All, All, 2, continuousDetection: true );
			world.SetLinearVelocity( shot, new Vector3( 0, 0, -120 ) );
			world.SetAwakeState( plank, true );
			for ( int i = 0; i < 10; i++ )
			{
				world.Step( Dt );
			}
			float z = world.GetBodyPose( shot ).Position.Z;
			Assert.True( z > -5.1f, $"the bullet passed the plank: z = {z}" );
		}

		[Fact]
		public void AFastBodyCrossingAThinTriggerEntersAndExitsItWithoutAFlag()
		{
			using PhysicsWorld world = WorldInternal();
			const int TriggerId = 3;
			world.AddStatic( AtInternal( 0, 0, -10 ), world.AddBoxShape( new Vector3( 10, 10, 0.1f ) ), All, All, TriggerId, PhysicsObjectKind.Trigger );
			BodyHandle ball = world.AddDynamicBody( AtInternal( 0, 0, 0 ), world.AddSphereShape( 0.1f ), 0.1f, All, All, 4 );
			world.SetLinearVelocity( ball, new Vector3( 0, 0, -300 ) );
			List<(int, int, bool)> events = new List<(int, int, bool)>();
			// 5 m a step: it crosses during the second (enters), starts the third on the trigger's face (still in), exits
			for ( int i = 0; i < 4; i++ )
			{
				foreach ( OverlapEvent e in world.Step( Dt ) )
				{
					if ( e.OwnerIdA == TriggerId )
					{
						events.Add( (e.OwnerIdA, e.OwnerIdB, e.Entered) );
					}
				}
			}
			Assert.Equal( [ (TriggerId, 4, true), (TriggerId, 4, false) ], events );
			Assert.True( world.GetBodyPose( ball ).Position.Z < -10, "a trigger must not stop a body" );
		}
	}
}