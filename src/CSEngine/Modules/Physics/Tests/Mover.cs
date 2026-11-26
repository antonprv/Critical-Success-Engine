// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Numerics;
using Xunit;

namespace Physics.Tests
{
	/// <summary>
	/// The character mover (Box3D's: planes gathered, the move solved against all of them, then cast): it stands, slides
	/// along walls, settles in corners without jitter, stays on a slope going down, crosses mesh seams, gets out of what
	/// it starts in and pushes dynamic bodies.
	/// </summary>
	public class Mover
	{
		private const float Dt = 1 / 60f;
		private const uint All = uint.MaxValue;
		private const float Radius = 0.4f;
		private const float Cylinder = 1.0f;
		private const float Stand = Radius + Cylinder / 2;

		private static PhysicsTransform AtInternal( float x, float y, float z ) => PhysicsTransform.FromPosition( new Vector3( x, y, z ) );

		private static PhysicsWorld WorldInternal()
		{
			PhysicsWorld world = new PhysicsWorld( new PhysicsWorldSettings( new Vector3( 0, -10, 0 ) ) );
			world.AddStatic( AtInternal( 0, -1, 0 ), world.AddBoxShape( new Vector3( 100, 2, 100 ) ), All, All, 1 );
			return world;
		}

		private static BodyHandle CharacterInternal( PhysicsWorld world, Vector3 at ) =>
			world.AddKinematicBody( PhysicsTransform.FromPosition( at ), world.AddCapsuleShape( Radius, Cylinder ), All, All, 9 );

		/// <summary>Moves the character for `steps` ticks at `velocity` (with gravity), as the engine does each step.</summary>
		private static CharacterMoveResult WalkInternal( PhysicsWorld world, BodyHandle self, ref Vector3 position, Vector3 velocity, int steps )
		{
			CharacterMoveResult result = default;
			Vector3 v = velocity;
			for ( int i = 0; i < steps; i++ )
			{
				v.Y -= 10 * Dt;
				result = world.MoveCharacter( self, position, v, Dt, Radius, Cylinder, All, All, CharacterMoveOptions.Default );
				position = result.Position;
				v = new Vector3( velocity.X, result.Velocity.Y, velocity.Z );
				world.SetBodyPose( self, PhysicsTransform.FromPosition( position ) );
				world.Step( Dt );
			}
			return result;
		}

		[Fact]
		public void ItStandsOnTheFloor()
		{
			using PhysicsWorld world = WorldInternal();
			Vector3 position = new Vector3( 0, Stand + 0.3f, 0 );
			BodyHandle self = CharacterInternal( world, position );
			CharacterMoveResult result = WalkInternal( world, self, ref position, Vector3.Zero, 60 );
			Assert.True( result.IsOnFloor );
			Assert.InRange( position.Y, Stand - 0.01f, Stand + 0.02f );
			Assert.InRange( result.FloorNormal.Y, 0.99f, 1.01f );
		}

		[Fact]
		public void ItSlidesAlongAWallAndLosesOnlyTheSpeedIntoIt()
		{
			using PhysicsWorld world = WorldInternal();
			world.AddStatic( AtInternal( 0, 2, -3 ), world.AddBoxShape( new Vector3( 20, 4, 1 ) ), All, All, 2 );
			Vector3 position = new Vector3( 0, Stand, 0 );
			BodyHandle self = CharacterInternal( world, position );
			CharacterMoveResult result = WalkInternal( world, self, ref position, new Vector3( 3, 0, -3 ), 90 );
			// the wall's face is at z = -2.5: never inside it
			Assert.True( position.Z > -2.5f + Radius - 0.02f, $"z = {position.Z}" );
			Assert.InRange( result.Velocity.X, 2.9f, 3.1f );
			Assert.InRange( result.Velocity.Z, -0.05f, 0.05f );
		}

		[Fact]
		public void ItSettlesInACornerWithoutJitter()
		{
			using PhysicsWorld world = WorldInternal();
			world.AddStatic( AtInternal( 0, 2, -3 ), world.AddBoxShape( new Vector3( 20, 4, 1 ) ), All, All, 2 );
			world.AddStatic( AtInternal( 3, 2, 0 ), world.AddBoxShape( new Vector3( 1, 4, 20 ) ), All, All, 3 );
			Vector3 position = new Vector3( 0, Stand, 0 );
			BodyHandle self = CharacterInternal( world, position );
			WalkInternal( world, self, ref position, new Vector3( 4, 0, -4 ), 120 );
			Vector3 settled = position;
			WalkInternal( world, self, ref position, new Vector3( 4, 0, -4 ), 30 );
			Assert.True( Vector3.Distance( settled, position ) < 0.005f, $"moved {Vector3.Distance( settled, position )} m in a corner" );
			Assert.True( position.X < 2.5f - Radius + 0.02f && position.Z > -2.5f + Radius - 0.02f, $"{position}" );
		}

		[Fact]
		public void ItStaysOnASlopeGoingDown()
		{
			using PhysicsWorld world = WorldInternal();
			// a 20° ramp falling towards +x
			Quaternion tilt = Quaternion.CreateFromAxisAngle( Vector3.UnitZ, -20 * MathF.PI / 180 );
			world.AddStatic( new PhysicsTransform( new Vector3( 10, 3, 0 ), tilt ), world.AddBoxShape( new Vector3( 20, 1, 10 ) ), All, All, 2 );
			float top = 3 + 0.5f / MathF.Cos( 20 * MathF.PI / 180 ) + 10 * MathF.Tan( 20 * MathF.PI / 180 );
			Vector3 position = new Vector3( 1, top + Stand + 0.2f, 0 );
			BodyHandle self = CharacterInternal( world, position );
			WalkInternal( world, self, ref position, Vector3.Zero, 30 );
			int airborne = 0;
			for ( int i = 0; i < 60; i++ )
			{
				if ( !WalkInternal( world, self, ref position, new Vector3( 5, 0, 0 ), 1 ).IsOnFloor )
				{
					airborne++;
				}
			}
			Assert.Equal( 0, airborne );
		}

		[Fact]
		public void ItCrossesTheSeamOfTwoMeshTrianglesWithoutAHitch()
		{
			using PhysicsWorld world = WorldInternal();
			// a flat two-triangle quad 0.5 m over the floor, facing up (Bepu's winding), the seam along the diagonal
			Vector3[] quad =
			[
				new( -10, 0.5f, -10 ), new( 10, 0.5f, -10 ), new( 10, 0.5f, 10 ),
				new( -10, 0.5f, -10 ), new( 10, 0.5f, 10 ), new( -10, 0.5f, 10 ),
			];
			world.AddStatic( AtInternal( 0, 0, 0 ), world.AddTriangleMeshShape( quad, Vector3.One ), All, All, 2 );
			Vector3 position = new Vector3( -5, 0.5f + Stand + 0.1f, 4 );
			BodyHandle self = CharacterInternal( world, position );
			WalkInternal( world, self, ref position, Vector3.Zero, 30 );
			float slowest = float.MaxValue;
			for ( int i = 0; i < 90; i++ )
			{
				Vector3 before = position;
				WalkInternal( world, self, ref position, new Vector3( 4, 0, -4 ), 1 );
				slowest = MathF.Min( slowest, Vector3.Distance( before, position ) / Dt );
			}
			Assert.True( slowest > 5.5f, $"slowest {slowest} m/s of 5.66" );
			Assert.InRange( position.Y, 0.5f + Stand - 0.02f, 0.5f + Stand + 0.02f );
		}

		[Fact]
		public void ItGetsOutOfABoxItStartsIn()
		{
			using PhysicsWorld world = WorldInternal();
			world.AddStatic( AtInternal( 0.5f, 1, 0 ), world.AddBoxShape( new Vector3( 1, 2, 4 ) ), All, All, 2 );
			Vector3 position = new Vector3( 0, Stand, 0 );
			BodyHandle self = CharacterInternal( world, position );
			WalkInternal( world, self, ref position, Vector3.Zero, 30 );
			Assert.True( position.X < -Radius + 0.02f, $"x = {position.X}" );
		}

		[Fact]
		public void ItPushesADynamicBox()
		{
			using PhysicsWorld world = WorldInternal();
			BodyHandle box = world.AddDynamicBody( AtInternal( 2, 0.5f, 0 ), world.AddBoxShape( Vector3.One ), 5, All, All, 2 );
			Vector3 position = new Vector3( 0, Stand, 0 );
			BodyHandle self = CharacterInternal( world, position );
			WalkInternal( world, self, ref position, new Vector3( 3, 0, 0 ), 90 );
			Assert.True( world.GetBodyPose( box ).Position.X > 4, $"box at {world.GetBodyPose( box ).Position.X}" );
		}
	}
}