import { describe, expect, it } from "vitest";
import { RigidBody } from "../Source/Engine/Components/Physics/PhysicsBodies";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { Shapes } from "../Source/Engine/Core/Shapes";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import { FQuat } from "../Source/Engine/Math/Quat";
import {
	BlenderToLegacyVector,
	LegacyToBlenderVector,
} from "../Source/Engine/Math/WorldBasis";
import { EPhysOpType } from "../Source/Workers/Common/CommonEnums";
import { MakeEngine } from "./engine";

function Fixture() {
	const engine = MakeEngine();
	const entity = engine.world.Spawn( Ent( "Body", [
		Comp( RigidBody, { Shape: Shapes.Sphere( 0.5 ) } ),
	], { coordinateVersion: 1, position: [2, 3, -4] } ) );

	engine.world.FlushLifecycle();
	engine.Commands();
	return { engine, entity, body: entity.GetComponent( RigidBody )! };
}

describe( "Blender body physics API", () => {
	it(
		"copies native kinematic and teleport poses into distinct wire "
			+ "commands",
		() => {
			const { engine, entity } = Fixture();

			engine.physics.SetKinematicTarget(
				entity.Id,
				[2, 4, 6, 0, 0, 0, 1],
			);
			engine.physics.SetPose( entity.Id, [3, 5, 7, 0, 0, 1, 0] );
			const commands = engine.Commands();

			expect( commands[0] ).toMatchObject( {
				operation: EPhysOpType.SetKinematicTarget,
				transform: [2, 6, -4, 0, 0, 0, 1],
			} );
			expect( commands[1] ).toMatchObject( {
				operation: EPhysOpType.SetPose,
				transform: [3, 7, -5, 0, 1, 0, 0],
			} );
		},
	);
	it(
		"teleports with native position and orientation and retains rotation "
			+ "when omitted",
		() => {
			const { engine, entity, body } = Fixture();
			const rotation = FQuat.FromYawPitch( 0.7, -0.3 );

			body.Teleport( new FVec3( 3, 5, 7 ), rotation );
			expect( entity.Transform.Position.ToTuple() ).toEqual( [3, 5, 7] );
			expect( entity.Transform.Rotation.ToTuple() )
				.toEqual( rotation.ToTuple() );
			const first = engine.Commands()[0]!;

			expect( first ).toMatchObject( {
				operation: EPhysOpType.SetPose,
				transform: [
					3,
					7,
					-5,
					rotation.X,
					rotation.Z,
					-rotation.Y,
					rotation.W,
				],
			} );
			body.Teleport( new FVec3( -2, 4, 6 ) );
			expect( entity.Transform.Rotation.ToTuple() )
				.toEqual( rotation.ToTuple() );
			expect( engine.Commands()[0] ).toMatchObject( {
				transform: [
					-2,
					6,
					-4,
					rotation.X,
					rotation.Z,
					-rotation.Y,
					rotation.W,
				],
			} );
		},
	);
	it(
		"exposes native body state from spawn and reuses both coordinate views "
			+ "on snapshots",
		() => {
			const { engine, entity, body } = Fixture();
			const native = engine.physics.GetBodyState( entity.Id )!;
			const legacy = engine.physics.GetLegacyBodyState( entity.Id )!;

			expect( native.Position.ToTuple() ).toEqual( [2, 4, 3] );
			expect( legacy.Position.ToTuple() ).toEqual( [2, 3, -4] );
			engine.Step( [{
				id: entity.Id, pos: [5, 6, 7], quat: [0, 1, 0, 0],
				linear: [8, 9, 10], angular: [11, 12, 13],
			}] );
			expect( engine.physics.GetBodyState( entity.Id ) ).toBe( native );
			expect( engine.physics.GetLegacyBodyState( entity.Id ) )
				.toBe( legacy );
			expect( native.Position.ToTuple() ).toEqual( [5, -7, 6] );
			expect( native.Rotation.ToTuple() ).toEqual( [0, 0, 1, 0] );
			expect( body.LinearVelocity.ToTuple() ).toEqual( [8, -10, 9] );
			expect( body.LinearVelocity ).toBe( native.LinearVelocity );
			expect( body.AngularVelocity.ToTuple() ).toEqual( [11, -13, 12] );
			expect( body.LegacyLinearVelocity.ToTuple() ).toEqual( [8, 9, 10] );
			expect( entity.Transform.Position.ToTuple() )
				.toEqual( native.Position.ToTuple() );
			expect( entity.Transform.Rotation.ToTuple() )
				.toEqual( native.Rotation.ToTuple() );
		},
	);

	it(
		"sends velocities along all six Blender directions through the current "
			+ "wire adapter",
		() => {
			const { engine, entity, body } = Fixture();

			for ( const axis of [FVec3.Right(), FVec3.Forward(), FVec3.Up()] ) {
				for ( const sign of [1, -1] ) {
					const velocity = axis.Mul( sign * 3 );

					body.SetLinearVelocity( velocity );
					body.SetAngularVelocity( velocity );
					engine.physics.SetLinearVelocity( entity.Id, velocity );
					engine.physics.SetAngularVelocity( entity.Id, velocity );
					const commands = engine.Commands();

					expect( commands ).toHaveLength( 4 );
					for ( const command of commands ) {
						expect( command ).toMatchObject( {
							velocity: BlenderToLegacyVector(
								velocity.ToTuple(),
							),
						} );
					}
					expect( velocity.ToTuple() )
						.toEqual( axis.Mul( sign * 3 ).ToTuple() );
				}
			}
		},
	);

	it(
		"uses the native body centre for an off-centre impulse and preserves "
			+ "torque handedness",
		() => {
			const { engine, entity, body } = Fixture();
			const impulse = new FVec3( 3, 5, 7 );
			const offset = new FVec3( 2, 4, 6 );

			body.ApplyImpulse(
				impulse,
				entity.Transform.Position.Add( offset ),
			);
			body.ApplyImpulse( FVec3.Up() );
			const commands = engine.Commands();
			const command = commands[0]!;

			if ( command.operation
				!== EPhysOpType.ApplyImpulse ) {
				throw new Error( "Expected impulse" );
			}
			expect( command.impulse ).toEqual( [3, 7, -5] );
			expect( command.offset ).toEqual( [2, 6, -4] );
			const legacyTorque = FVec3.FromTuple( command.offset )
				.Cross( FVec3.FromTuple( command.impulse ) );

			expect( LegacyToBlenderVector( legacyTorque.ToTuple() ) )
				.toEqual( offset.Cross( impulse ).ToTuple() );
			expect( commands[1] )
				.toMatchObject( { impulse: [0, 1, 0], offset: [0, 0, 0] } );
		},
	);

	it(
		"keeps state views isolated across remove and respawn, and returns "
			+ "zero velocities without state",
		() => {
			const { engine, entity, body } = Fixture();
			const old = engine.physics.GetBodyState( entity.Id )!;

			engine.physics.RemoveBody( entity.Id );
			expect( engine.physics.GetBodyState( entity.Id ) ).toBeUndefined();
			expect( engine.physics.GetLegacyBodyState( entity.Id ) )
				.toBeUndefined();
			expect( body.LinearVelocity.ToTuple() ).toEqual( [0, 0, 0] );
			expect( body.AngularVelocity.ToTuple() ).toEqual( [0, 0, 0] );
			body.OnEnable();
			engine.Step(
				[
					{
						id: entity.Id,
						pos: [10, 20, 30],
						quat: FQuat.Identity().ToTuple(),
					},
				],
			);
			expect( engine.physics.GetBodyState( entity.Id ) ).not.toBe( old );
			expect( old.Position.ToTuple() ).toEqual( [2, 4, 3] );
			expect( entity.Transform.Position.ToTuple() )
				.toEqual( [10, -30, 20] );
		},
	);
} );
