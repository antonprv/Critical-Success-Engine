// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Numerics;
using Xunit;

namespace Physics.Tests
{
	/// <summary>
	/// Characters moved inside the physics step: the movement traits and the mover run in the same step, so the floor
	/// the traits see is that step's; a jump, a moving platform, noclip, and a trait of one's own.
	/// </summary>
	public class Characters
	{
		private const float Dt = 1 / 60f;
		private const uint All = uint.MaxValue;
		private const float Radius = 0.4f;
		private const float Cylinder = 1.0f;
		private const float Stand = Radius + Cylinder / 2;

		private static PhysicsTransform AtInternal( float x, float y, float z ) => PhysicsTransform.FromPosition( new Vector3( x, y, z ) );

		[Fact]
		public void BlenderMoverSweepsAnUprightCapsuleAndFindsTheZFloor()
		{
			using PhysicsWorld world = new PhysicsWorld( new PhysicsWorldSettings( new Vector3( 0, 0, -10 ) ) );
			world.AddStatic( AtInternal( 0, 0, -1 ), world.AddBoxShape( new Vector3( 20, 20, 2 ) ), All, All, 1 );
			Vector3 start = new Vector3( 0, 0, 2 );
			Quaternion capsuleRotation = Quaternion.CreateFromAxisAngle( Vector3.UnitX, MathF.PI / 2 );
			BodyHandle body = world.AddKinematicBody( new PhysicsTransform( start, capsuleRotation ),
				world.AddCapsuleShape( Radius, Cylinder ), All, All, 9 );
			CharacterMoveResult landed = world.MoveCharacter( body, start, new Vector3( 0, 0, -10 ), 0.2f,
				Radius, Cylinder, All, All, CharacterMoveOptions.Default, zUp: true );
			Assert.True( landed.IsOnFloor );
			Assert.InRange( landed.Position.Z, Stand - 0.03f, Stand + 0.03f );
			Assert.InRange( landed.FloorNormal.Z, 0.99f, 1f );
			Assert.Equal( 1, landed.GroundOwnerId );
			CharacterMoveResult walking = world.MoveCharacter( body, landed.Position, Vector3.UnitY, Dt,
				Radius, Cylinder, All, All, CharacterMoveOptions.Default, zUp: true );
			Assert.True( walking.IsOnFloor );
			Assert.InRange( walking.Position.Y, Dt - 0.001f, Dt + 0.001f );
		}

		private static PhysicsWorld WorldInternal()
		{
			PhysicsWorld world = new PhysicsWorld( new PhysicsWorldSettings( new Vector3( 0, -10, 0 ) ) );
			world.AddStatic( AtInternal( 0, -1, 0 ), world.AddBoxShape( new Vector3( 200, 2, 200 ) ), All, All, 1 );
			return world;
		}

		private static CharacterSetup SetupInternal( MovementPreset preset )
		{
			MovementProfile profile = MovementProfile.Default;
			MovementPresets.SetDefaultProfile( preset, ref profile );
			return new CharacterSetup
			{
				Radius = Radius,
				CylinderLength = Cylinder,
				Layer = All,
				Mask = All,
				Options = CharacterMoveOptions.Default,
				Preset = preset,
				Profile = profile,
				Doom3JumpHeightInches = 90,
			};
		}

		private static BodyHandle CharacterInternal( PhysicsWorld world, Vector3 at, MovementPreset preset = MovementPreset.Quake, IMovementTrait[]? traits = null )
		{
			BodyHandle body = world.AddKinematicBody( PhysicsTransform.FromPosition( at ), world.AddCapsuleShape( Radius, Cylinder ), All, All, 9 );
			world.SetCharacterController( body, SetupInternal( preset ), traits );
			return body;
		}

		private static CharacterState RunInternal( PhysicsWorld world, BodyHandle body, CharacterIntent intent, int steps )
		{
			for ( int i = 0; i < steps; i++ )
			{
				world.SetCharacterIntent( body, intent );
				world.Step( Dt );
				intent.Jump = false;
			}
			Assert.True( world.TryGetCharacterState( body, out CharacterState state ) );
			return state;
		}

		[Fact]
		public void BlenderWorldControllerWalksJumpsAndLandsDuringThePhysicsStep()
		{
			using PhysicsWorld world = new PhysicsWorld( new PhysicsWorldSettings( new Vector3( 0, 0, -10 ), zUp: true ) );
			world.AddStatic( AtInternal( 0, 0, -1 ), world.AddBoxShape( new Vector3( 200, 200, 2 ) ), All, All, 1 );
			BodyHandle body = CharacterInternal( world, new Vector3( 0, 0, Stand + 1 ) );
			CharacterState state = RunInternal( world, body, default, 60 );
			Assert.True( state.IsOnFloor );
			Assert.InRange( state.Position.Z, Stand - 0.01f, Stand + 0.02f );
			Assert.InRange( state.FloorNormal.Z, 0.99f, 1f );
			Vector3 capsuleUp = Vector3.Transform( Vector3.UnitY, world.GetBodyPose( body ).Orientation );
			Assert.InRange( capsuleUp.Z, 0.99f, 1.01f );

			state = RunInternal( world, body, new CharacterIntent { Wish = Vector3.UnitY }, 90 );
			Assert.True( state.IsOnFloor );
			Assert.InRange( state.Velocity.Y, 6.9f, 7.1f );
			state = RunInternal( world, body, new CharacterIntent { Jump = true, Wish = Vector3.UnitY }, 12 );
			Assert.False( state.IsOnFloor );
			Assert.True( state.Position.Z > Stand + 0.2f );
			state = RunInternal( world, body, default, 120 );
			Assert.True( state.IsOnFloor );
			Assert.InRange( state.Position.Z, Stand - 0.01f, Stand + 0.02f );
		}

		[Fact]
		public void ItLandsAndRunsAtThePresetsSpeed()
		{
			using PhysicsWorld world = WorldInternal();
			BodyHandle body = CharacterInternal( world, new Vector3( 0, Stand + 1, 0 ) );
			CharacterState state = RunInternal( world, body, default, 60 );
			Assert.True( state.IsOnFloor );
			Assert.InRange( state.Position.Y, Stand - 0.01f, Stand + 0.02f );

			state = RunInternal( world, body, new CharacterIntent { Wish = Vector3.UnitX }, 90 );
			Assert.True( state.IsOnFloor );
			Assert.InRange( state.Velocity.X, 6.9f, 7.1f );
			// the body follows the character: drawn and felt where it is
			Assert.True( Vector3.Distance( world.GetBodyPose( body ).Position, state.Position ) < 0.01f );
		}

		[Fact]
		public void AJumpReachesThePresetsHeightAndLands()
		{
			using PhysicsWorld world = WorldInternal();
			BodyHandle body = CharacterInternal( world, new Vector3( 0, Stand, 0 ) );
			RunInternal( world, body, default, 30 );
			float top = 0;
			CharacterIntent intent = new CharacterIntent { Jump = true };
			for ( int i = 0; i < 120; i++ )
			{
				CharacterState state = RunInternal( world, body, intent, 1 );
				intent.Jump = false;
				top = MathF.Max( top, state.Position.Y - Stand );
			}
			// the Quake preset jumps 1.5 m
			Assert.InRange( top, 1.4f, 1.6f );
			Assert.True( RunInternal( world, body, default, 1 ).IsOnFloor );
		}

		[Fact]
		public void AMovingPlatformCarriesIt()
		{
			using PhysicsWorld world = WorldInternal();
			BodyHandle platform = world.AddKinematicBody( AtInternal( 0, 0.25f, 0 ), world.AddBoxShape( new Vector3( 4, 0.5f, 4 ) ), All, All, 5 );
			BodyHandle body = CharacterInternal( world, new Vector3( 0, 0.5f + Stand, 0 ) );
			RunInternal( world, body, default, 20 );
			for ( int i = 0; i < 60; i++ )
			{
				world.SetKinematicTarget( platform, AtInternal( ( i + 1 ) * 2 * Dt, 0.25f, 0 ) );
				RunInternal( world, body, default, 1 );
			}
			Assert.True( world.TryGetCharacterState( body, out CharacterState state ) );
			Assert.InRange( state.Position.X, 1.8f, 2.1f );
			Assert.True( state.IsOnFloor );
		}

		[Fact]
		public void AVelocityAScriptSetLaunchesIt()
		{
			using PhysicsWorld world = WorldInternal();
			BodyHandle body = CharacterInternal( world, new Vector3( 0, Stand, 0 ) );
			RunInternal( world, body, default, 30 );
			float top = 0;
			CharacterIntent intent = new CharacterIntent { SetVelocity = true, Velocity = new Vector3( 0, 12, 0 ) };
			for ( int i = 0; i < 90; i++ )
			{
				top = MathF.Max( top, RunInternal( world, body, intent, 1 ).Position.Y - Stand );
				intent = default;
			}
			// 12 m/s up under 10 m/s²: 7.2 m
			Assert.InRange( top, 6.8f, 7.4f );
		}

		[Fact]
		public void NoclipFliesThroughAWall()
		{
			using PhysicsWorld world = WorldInternal();
			world.AddStatic( AtInternal( 3, 2, 0 ), world.AddBoxShape( new Vector3( 1, 4, 20 ) ), All, All, 2 );
			BodyHandle body = CharacterInternal( world, new Vector3( 0, Stand + 2, 0 ) );
			CharacterState state = RunInternal( world, body, new CharacterIntent { Wish = Vector3.UnitX, Noclip = true, NoclipSpeed = 10 }, 60 );
			Assert.InRange( state.Position.X, 9.9f, 10.1f );
			Assert.InRange( state.Position.Y, Stand + 1.99f, Stand + 2.01f );
		}

		private sealed class Wind : IMovementTrait
		{
			public void Process( ref MovementContext context, ref Vector3 velocity, float delta ) => velocity.Z = 3;
		}

		[Fact]
		public void ATraitOfOnesOwnRunsInTheStep()
		{
			using PhysicsWorld world = WorldInternal();
#pragma warning disable CS0618 // Legacy construction name.
			BodyHandle body = CharacterInternal( world, new Vector3( 0, Stand, 0 ), MovementPreset.Custom, [ new GravityTrait(), new Wind() ] );
#pragma warning restore CS0618
			CharacterState state = RunInternal( world, body, default, 60 );
			Assert.InRange( state.Position.Z, 2.9f, 3.1f );
			Assert.True( state.IsOnFloor );
		}
	}
}
