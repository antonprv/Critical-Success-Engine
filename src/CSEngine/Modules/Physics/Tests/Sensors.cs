// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Numerics;
using Xunit;

namespace Physics.Tests
{
	/// <summary>
	/// Triggers are the physics' own sensors (CSPhysics.Sensors, after Box3D): they run in parallel with the same events
	/// on any thread count, a static one with nothing awake near it is not queried again, and they wake nothing.
	/// </summary>
	public class Sensors
	{
		private const float Dt = 1 / 60f;
		private const uint All = uint.MaxValue;

		private static PhysicsTransform AtInternal( float x, float y, float z ) => PhysicsTransform.FromPosition( new Vector3( x, y, z ) );

		private static PhysicsWorld WorldInternal( bool threads )
		{
			PhysicsWorld world = new PhysicsWorld( new PhysicsWorldSettings( new Vector3( 0, -10, 0 ), useMultithreading: threads ) );
			world.AddStatic( AtInternal( 0, -1, 0 ), world.AddBoxShape( new Vector3( 100, 2, 100 ) ), All, All, 1 );
			return world;
		}

		private static List<(int, int, bool)> Rain( bool threads )
		{
			using PhysicsWorld world = WorldInternal( threads );
			ShapeHandle cell = world.AddBoxShape( new Vector3( 2, 3, 2 ) );
			for ( int i = 0; i < 64; i++ )
			{
				world.AddStatic( AtInternal( ( i % 8 ) * 2.5f - 9, 1.5f, ( i / 8 ) * 2.5f - 9 ), cell, All, All, 100 + i, PhysicsObjectKind.Trigger );
			}
			ShapeHandle ball = world.AddSphereShape( 0.3f );
			for ( int i = 0; i < 200; i++ )
			{
				world.AddDynamicBody( AtInternal( ( i % 20 ) - 9.5f, 4 + ( i / 20 ) * 0.8f, ( ( i * 7 ) % 20 ) - 9.5f ), ball, 1, All, All, 1000 + i );
			}
			List<(int, int, bool)> events = new List<(int, int, bool)>();
			for ( int step = 0; step < 240; step++ )
			{
				foreach ( OverlapEvent e in world.Step( Dt ) )
				{
					if ( e.OwnerIdA >= 100 && e.OwnerIdA < 164 )
					{
						events.Add( (e.OwnerIdA, e.OwnerIdB, e.Entered) );
					}
				}
			}
			return events;
		}

		[Fact]
		public void ManyTriggersGiveTheSameEventsOnOneThreadAndOnMany()
		{
			List<(int, int, bool)> one = Rain( false );
			List<(int, int, bool)> many = Rain( true );
			Assert.True( one.Count >= 100, $"{one.Count} events" );
			Assert.Equal( one, many );
		}

		[Fact]
		public void AStaticTriggerWithNothingAwakeNearItIsNotQueriedAgainAndKeepsWhoIsInside()
		{
			using PhysicsWorld world = WorldInternal( true );
			world.AddStatic( AtInternal( 0, 1, 0 ), world.AddBoxShape( new Vector3( 4, 2, 4 ) ), All, All, 2, PhysicsObjectKind.Trigger );
			world.AddStatic( AtInternal( 30, 1, 0 ), world.AddBoxShape( new Vector3( 4, 2, 4 ) ), All, All, 3, PhysicsObjectKind.Trigger );
			BodyHandle ball = world.AddDynamicBody( AtInternal( 0, 3, 0 ), world.AddSphereShape( 0.5f ), 1, All, All, 10 );
			List<(int, int, bool)> events = new List<(int, int, bool)>();
			int updated = 0;
			for ( int i = 0; i < 600; i++ )
			{
				foreach ( OverlapEvent e in world.Step( Dt ) )
				{
					events.Add( (e.OwnerIdA, e.OwnerIdB, e.Entered) );
				}
				updated = world.TriggersUpdated;
			}
			Assert.False( world.GetAwakeState( ball ) );
			// asleep inside: no false exit, and neither trigger is queried any more
			Assert.Contains( (2, 10, true), events );
			Assert.DoesNotContain( (2, 10, false), events );
			Assert.Equal( 0, updated );

			world.RemoveBody( ball );
			Assert.Contains( new OverlapEvent( 2, 10, false ), world.Step( Dt ).ToArray() );
		}

		[Fact]
		public void ATriggerWakesNothing()
		{
			using PhysicsWorld world = WorldInternal( true );
			BodyHandle ball = world.AddDynamicBody( AtInternal( 0, 0.5f, 0 ), world.AddSphereShape( 0.5f ), 1, All, All, 10 );
			for ( int i = 0; i < 300; i++ )
			{
				world.Step( Dt );
			}
			Assert.False( world.GetAwakeState( ball ) );
			BodyHandle trigger = world.AddKinematicBody( AtInternal( -6, 1, 0 ), world.AddBoxShape( new Vector3( 2, 2, 2 ) ), All, All, 2, PhysicsObjectKind.Trigger );
			bool entered = false;
			for ( int i = 0; i < 60; i++ )
			{
				world.SetKinematicTarget( trigger, AtInternal( -6 + i * 0.1f, 1, 0 ) );
				foreach ( OverlapEvent e in world.Step( Dt ) )
				{
					entered |= e.OwnerIdA == 2 && e.OwnerIdB == 10 && e.Entered;
				}
			}
			Assert.True( entered );
			Assert.False( world.GetAwakeState( ball ) );
		}
	}
}