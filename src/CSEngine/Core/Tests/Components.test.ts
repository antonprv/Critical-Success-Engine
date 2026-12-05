// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Answer } from "./SentCommands";
import { describe, expect, it, vi } from "vitest";
import {
	CameraComponent,
	FixedCamera,
} from "../Source/Engine/Components/Camera/CameraComponent";
import { Follower } from "../Source/Engine/Components/Follower";
import { ERendMesh } from "../Source/Workers/Common/CommonEnums";
import { MeshRenderer } from "../Source/Engine/Components/MeshRenderer";
import { Light } from "../Source/Engine/Components/Light";
import {
	EMovementPreset,
	MProfile,
} from "../Source/Engine/Components/Mover/MovementTypes";
import {
	MoverComponent,
} from "../Source/Engine/Components/Mover/MoverComponent";
import {
	CharacterBody,
} from "../Source/Engine/Components/Physics/CharacterBody";
import {
	KinematicBody,
	RigidBody,
	StaticBody,
} from "../Source/Engine/Components/Physics/PhysicsBodies";
import {
	Projectile,
	type IProjectileHitListener,
} from "../Source/Engine/Components/Physics/Projectile";
import { Component } from "../Source/Engine/Core/Component";
import { ECollisionLayer } from "../Source/Engine/Core/CollisionLayer";
import type { Entity } from "../Source/Engine/Core/Entity";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { Meshes, Shapes } from "../Source/Engine/Core/Shapes";
import { FQuat } from "../Source/Engine/Math/Quat";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import { BlenderToLegacyVector } from "../Source/Engine/Math/WorldBasis";
import {
	EInputEvtType,
	EPhysBodyType,
	EPhysObjectKind,
	EPhysOpType,
	EPhysQueryType,
	ERendOpType,
	EUiMsg,
} from "../Source/Workers/Common/CommonEnums";
import type {
	FPhysicsCommand,
} from "../Source/Workers/Protocol/PhysicsGameLogicProtocol";
import { MakeEngine, type TestEngine } from "./engine";

const find = <T extends EPhysOpType>(
	commands: FPhysicsCommand[],
	operation: T,
): Extract<FPhysicsCommand, { operation: T; }>[] => commands.filter(
	( c ): c is Extract<FPhysicsCommand, { operation: T; }> => (
		c.operation === operation
	),
);

const settle = async (): Promise<void> => {
	await Promise.resolve(); await Promise.resolve();
};

describe( "Light", () => {
	it(
		"spawns a point light at its entity, white unless told; a spot one "
			+ "with its cone",
		() => {
			const t = MakeEngine();
			const point = t.world.Spawn(
				Ent(
					"Lamp",
					[ Comp( Light, { Intensity: 4, Range: 3 } ) ],
					{ coordinateVersion: 1, position: [ 1, 2, 3 ] },
				),
			);
			const spot = t.world.Spawn(
				Ent(
					"Spot",
					[
						Comp(
							Light,
							{
								Kind: "Spot",
								Angle: 0.4,
								Penumbra: 0.2,
								Color: [ 1, 0, 0 ],
							},
						),
					],
				),
			);

			t.world.FlushLifecycle();
			expect( t.ports.render.sent[0] ).toMatchObject( {
				operation: ERendOpType.SpawnEntity,
				entityId: point.Id,
				mesh: {
					shape: ERendMesh.Light,
					kind: "Point",
					intensity: 4,
					range: 3,
				},
				color: [ 1, 1, 1 ],
				transform: [ 1, -3, 2, 0, 0, 0, 1 ],
			} );
			expect( t.ports.render.sent[1] ).toMatchObject( {
				entityId: spot.Id,
				mesh: {
					shape: ERendMesh.Light,
					kind: "Spot",
					angle: 0.4,
					penumbra: 0.2,
				},
				color: [ 1, 0, 0 ],
			} );
			// it moves with its entity, as a mesh does
			expect( t.world.Renderables.has( point.Id ) ).toBe( true );
		},
	);
} );

describe( "MeshRenderer", () => {
	it(
		"spawns its mesh in the renderer, registers as renderable, and removes "
			+ "both on destroy",
		() => {
			const t = MakeEngine();
			const e = t.world.Spawn(
				Ent(
					"Thing",
					[
						Comp(
							MeshRenderer,
							{ Mesh: Meshes.Sphere( 1 ), Color: [1, 0, 0] },
						),
					],
					{ coordinateVersion: 1, position: [1, 2, 3] },
				),
			);
			t.world.FlushLifecycle();

			expect( t.ports.render.sent[0] )
				.toMatchObject(
					{
						operation: ERendOpType.SpawnEntity,
						entityId: e.Id,
						color: [1, 0, 0],
						transform: [1, -3, 2, 0, 0, 0, 1],
					},
				);
			expect( t.world.Renderables.has( e.Id ) ).toBe( true );

			e.Destroy();
			t.world.FlushDestroyed();
			expect( t.ports.render.sent.at( -1 ) )
				.toMatchObject(
					{ operation: ERendOpType.RemoveEntity, entityId: e.Id },
				);
			expect( t.world.Renderables.has( e.Id ) ).toBe( false );
		},
	);

	it(
		"starts hidden when asked to; SetVisible / SetColor tell the renderer, "
			+ "and repeats are ignored",
		() => {
			const t = MakeEngine();
			const e = t.world.Spawn(
				Ent(
					"Thing",
					[
						Comp(
							MeshRenderer,
							{ Mesh: Meshes.Box( 1, 1, 1 ), Visible: false },
						),
					],
				),
			);
			t.world.FlushLifecycle();
			const renderer = e.GetComponent( MeshRenderer )!;
			expect( t.ports.render.sent[1] )
				.toMatchObject(
					{ operation: ERendOpType.SetVisible, visible: false },
				);

			const before = t.ports.render.sent.length;
			renderer.SetVisible( false ); // no change
			expect( t.ports.render.sent.length ).toBe( before );
			renderer.SetVisible( true );
			expect( t.ports.render.sent.at( -1 ) )
				.toMatchObject(
					{ operation: ERendOpType.SetVisible, visible: true },
				);
			renderer.SetColor( [0, 1, 0] );
			expect( t.ports.render.sent.at( -1 ) )
				.toMatchObject(
					{ operation: ERendOpType.SetColor, color: [0, 1, 0] },
				);
			expect( renderer.Color ).toEqual( [0, 1, 0] );
		},
	);

	it( "without a mesh it does nothing at all", () => {
		const t = MakeEngine();
		const e = t.world.Spawn( Ent( "Empty", [Comp( MeshRenderer )] ) );
		t.world.FlushLifecycle();
		const renderer = e.GetComponent( MeshRenderer )!;
		renderer.SetVisible( false );
		renderer.SetColor( [1, 1, 1] );
		e.Destroy();
		t.world.FlushDestroyed();
		expect( t.ports.render.sent ).toEqual( [] );
		expect( t.world.Renderables.size ).toBe( 0 );
	} );
} );

describe( "Follower", () => {
	it(
		"keeps its entity at an offset in the target's local space, using the "
			+ "target's pose",
		() => {
			const t = MakeEngine();
			const turn = FQuat.FromAxisAngle( FVec3.LegacyUp(), Math.PI / 2 );
			t.world.Spawn(
				Ent(
					"Player",
					[],
					{
						coordinateVersion: 1,
						position: [10, 0, 0],
						rotation: turn.ToTuple(),
					},
				),
			);
			const f = t.world.Spawn(
				Ent( "Marker", [Comp( Follower, { Offset: [0, 0, -1] } )] ),
			);
			t.world.FlushLifecycle();
			t.Frame();

			// Forward (-Z) of a player turned 90 degrees about Y is -X.
			expect( f.LegacyTransform.Position.X ).toBeCloseTo( 9 );
			expect( f.LegacyTransform.Position.Z ).toBeCloseTo( 0 );
			expect( f.LegacyTransform.Rotation.ToTuple()[1] )
				.toBeCloseTo( turn.Y );
		},
	);

	it(
		"ignores the target's rotation when FollowRotation is off, and waits "
			+ "for a target to exist",
		() => {
			const t = MakeEngine();
			const f = t.world.Spawn(
				Ent(
					"Marker",
					[
						Comp(
							Follower,
							{ FollowRotation: false, Offset: [1, 0, 0] },
						),
					],
					{ coordinateVersion: 1, position: [5, 5, 5] },
				),
			);
			t.world.FlushLifecycle();
			t.Frame();
			// no target yet: untouched
			expect( f.LegacyTransform.Position.ToTuple() ).toEqual( [5, 5, 5] );

			t.world.Spawn(
				Ent(
					"Player",
					[],
					{
						coordinateVersion: 1,
						position: [0, 0, 0],
						rotation: FQuat.FromAxisAngle( FVec3.LegacyUp(), 1 )
							.ToTuple(),
					},
				),
			);
			t.world.FlushLifecycle();
			t.Frame();
			expect( f.LegacyTransform.Position.ToTuple() ).toEqual( [1, 0, 0] );
			expect( f.LegacyTransform.Rotation.ToTuple() )
				.toEqual( [0, 0, 0, 1] );
		},
	);
} );

describe( "physics body components", () => {
	it(
		"StaticBody spawns an immobile solid body and removes it on destroy",
		() => {
			const t = MakeEngine();
			const e = t.world.Spawn(
				Ent(
					"Wall",
					[
						Comp(
							StaticBody,
							{
								Shape: Shapes.Box( 1, 1, 1 ),
								Layer: ECollisionLayer.World,
								Mask: ECollisionLayer.Prop,
							},
						),
					],
				),
			);
			t.world.FlushLifecycle();
			expect( find( t.Commands(), EPhysOpType.SpawnBody )[0] )
				.toMatchObject(
					{
						entityId: e.Id,
						bodyType: EPhysBodyType.Static,
						objectKind: EPhysObjectKind.Solid,
						layer: ECollisionLayer.World,
						mask: ECollisionLayer.Prop,
					},
				);
			expect( t.physics.GetLegacyBodyState( e.Id ) ).toBeUndefined();
			e.GetComponent( StaticBody )!.OnPhysicsSync(); // nothing to sync

			e.Destroy();
			t.world.FlushDestroyed();
			expect( find( t.Commands(), EPhysOpType.RemoveBody )[0] )
				.toMatchObject( { entityId: e.Id } );
		},
	);

	it(
		"RigidBody is dynamic, takes mass/ccd, and mirrors the simulation into "
			+ "its Transform",
		() => {
			const t = MakeEngine();
			const e = t.world.Spawn(
				Ent(
					"Ball",
					[
						Comp(
							RigidBody,
							{
								Shape: Shapes.Sphere( 0.5 ),
								Mass: 3,
								ContinuousDetection: true,
							},
						),
					],
					{ coordinateVersion: 1, position: [0, 5, 0] },
				),
			);
			t.world.FlushLifecycle();
			expect( find( t.Commands(), EPhysOpType.SpawnBody )[0] )
				.toMatchObject(
					{
						bodyType: EPhysBodyType.Dynamic,
						mass: 3,
						continuousDetection: true,
						renderSlot: e.LegacyTransform.Slot,
					},
				);
			expect( e.LegacyTransform.IsPhysicsDriven ).toBe( true );

			const body = e.GetComponent( RigidBody )!;
			// spawn state, no step yet
			expect( body.LegacyLinearVelocity.ToTuple() ).toEqual( [0, 0, 0] );

			t.Step(
				[
					{
						id: e.Id,
						pos: [1, 2, 3],
						quat: [0, 0, 0, 1],
						linear: [4, 5, 6],
						angular: [7, 8, 9],
					},
				],
			);
			expect( e.LegacyTransform.Position.ToTuple() ).toEqual( [1, 2, 3] );
			expect( e.LegacyTransform.PreviousPosition.ToTuple() )
				.toEqual( [0, 5, 0] );
			expect( body.LegacyLinearVelocity.ToTuple() ).toEqual( [4, 5, 6] );
			expect( body.LegacyAngularVelocity.ToTuple() ).toEqual( [7, 8, 9] );
		},
	);

	it(
		"RigidBody velocity getters are zero when the body has no state, and "
			+ "OnPhysicsSync tolerates that",
		() => {
			const t = MakeEngine();
			const e = t.world.Spawn(
				Ent(
					"Ball",
					[Comp( RigidBody, { Shape: Shapes.Sphere( 0.5 ) } )],
				),
			);
			t.world.FlushLifecycle();
			// forget the state, as after a world reset
			t.physics.RemoveBody( e.Id );
			const body = e.GetComponent( RigidBody )!;
			expect( body.LegacyLinearVelocity.ToTuple() ).toEqual( [0, 0, 0] );
			expect( body.LegacyAngularVelocity.ToTuple() ).toEqual( [0, 0, 0] );
			expect( () => body.OnPhysicsSync() ).not.toThrow();
		},
	);

	it(
		"RigidBody commands: velocities, impulses (centred and at a point), "
			+ "teleport",
		() => {
			const t = MakeEngine();
			const e = t.world.Spawn(
				Ent(
					"Ball",
					[Comp( RigidBody, { Shape: Shapes.Sphere( 0.5 ) } )],
					{ coordinateVersion: 1, position: [1, 1, 1] },
				),
			);
			t.world.FlushLifecycle();
			t.Commands();
			const body = e.GetComponent( RigidBody )!;

			body.SetLegacyLinearVelocity( new FVec3( 1, 2, 3 ) );
			body.SetLegacyAngularVelocity( new FVec3( 4, 5, 6 ) );
			body.ApplyLegacyImpulse( new FVec3( 0, 7, 0 ) );
			body.ApplyLegacyImpulse( new FVec3( 0, 7, 0 ), new FVec3( 2, 1, 1 ) );
			body.TeleportLegacy( new FVec3( 9, 9, 9 ) );
			body.TeleportLegacy(
				new FVec3( 8, 8, 8 ),
				FQuat.FromAxisAngle( FVec3.LegacyUp(), 1 ),
			);

			const sent = t.Commands();
			expect( find( sent, EPhysOpType.SetLinearVelocity )[0] )
				.toMatchObject( { velocity: [1, 2, 3] } );
			expect( find( sent, EPhysOpType.SetAngularVelocity )[0] )
				.toMatchObject( { velocity: [4, 5, 6] } );
			const impulses = find( sent, EPhysOpType.ApplyImpulse );
			expect( impulses[0] )
				.toMatchObject( { impulse: [0, 7, 0], offset: [0, 0, 0] } );
			// world point relative to the body centre
			expect( impulses[1] ).toMatchObject( { offset: [1, 0, 0] } );
			const poses = find( sent, EPhysOpType.SetPose );
			expect( poses[0]!.transform.slice( 0, 3 ) ).toEqual( [9, 9, 9] );
			expect( poses[1]!.transform[4] ).toBeCloseTo( Math.sin( 0.5 ) );
		},
	);

	it(
		"KinematicBody reports its Transform to the simulation every physics "
			+ "step",
		() => {
			const t = MakeEngine();
			const e = t.world.Spawn(
				Ent(
					"Lift",
					[Comp( KinematicBody, { Shape: Shapes.Box( 4, 0.4, 4 ) } )],
					{ coordinateVersion: 1, position: [0, 1, 0] },
				),
			);
			t.world.FlushLifecycle();
			expect( find( t.Commands(), EPhysOpType.SpawnBody )[0] )
				.toMatchObject( { bodyType: EPhysBodyType.Kinematic } );

			e.LegacyTransform.Position.Y = 2;
			t.Step();
			expect( find( t.Commands(), EPhysOpType.SetKinematicTarget )[0] )
				.toMatchObject(
					{ entityId: e.Id, transform: [0, 2, 0, 0, 0, 0, 1] },
				);
			// The cached completed pose is drawn; the live target stays at Y=2.
			expect( e.LegacyTransform.IsPhysicsDriven ).toBe( true );
			// A later script rotation must not run ahead of the collider.
			e.LegacyTransform.Rotation.CopyFrom(
				FQuat.FromAxisAngle( FVec3.LegacyUp(), Math.PI / 2 ),
			);
			const drawn = new Float64Array( 7 );

			e.LegacyTransform.WriteInterpolated( 0, drawn, 0 );
			expect( drawn[1] ).toBe( 1 );
			expect( drawn[4] ).toBe( 0 );
			expect( drawn[6] ).toBe( 1 );
		},
	);
} );

describe( "CharacterBody", () => {
	it(
		"builds a capsule from radius/height, registers for results, and "
			+ "applies them only after a move was sent",
		() => {
			const t = MakeEngine();
			const e = t.world.Spawn(
				Ent(
					"Hero",
					[Comp( CharacterBody, { Radius: 0.4, Height: 1.8 } )],
					{ coordinateVersion: 1, position: [0, 1, 0] },
				),
			);
			t.world.FlushLifecycle();
			const body = e.GetComponent( CharacterBody )!;

			const spawn = find( t.Commands(), EPhysOpType.SpawnBody )[0]!;
			expect( spawn )
				.toMatchObject(
					{
						bodyType: EPhysBodyType.Kinematic,
						objectKind: EPhysObjectKind.Character,
						layer: ECollisionLayer.Character,
					},
				);
			expect( spawn.shape ).toEqual( Shapes.Capsule( 0.4, 1.8 ) );
			expect( body.Gravity.ToTuple() ).toEqual( [0, 0, -20] );

			// Before any move: snapshots move the body but the floor/velocity
			// results are ignored.
			t.Step(
				[{ id: e.Id, pos: [0, 1, 0] }],
				[{ id: e.Id, onFloor: true, ground: 5, velocity: [1, 1, 1] }],
			);
			expect( body.IsOnFloor ).toBe( false );
			expect( body.Velocity.ToTuple() ).toEqual( [0, 0, 0] );

			body.MoveAndSlide( 1 / 60 );
			const move = find( t.Commands(), EPhysOpType.MoveCharacter )[0]!;
			expect( move.options )
				.toEqual(
					{
						maxSlideIterations: 4,
						skinWidth: 0.015,
						maxFloorAngleDegrees: 46,
						floorProbeDistance: 0.08,
					},
				);

			t.Step(
				[{ id: e.Id, pos: [0, 1, 0] }],
				[
					{
						id: e.Id,
						onFloor: true,
						ground: 5,
						velocity: [1, 2, 3],
						normal: [0, 0.9, 0.1],
					},
				],
			);
			expect( body.IsOnFloor ).toBe( true );
			expect( body.GroundEntityId ).toBe( 5 );
			expect( body.Velocity.ToTuple() ).toEqual( [1, -3, 2] );
			expect( body.FloorNormal.ToTuple() ).toEqual( [0, -0.1, 0.9] );
		},
	);

	it(
		"Teleport clears momentum and moves the body; Face turns the visual",
		() => {
			const t = MakeEngine();
			const e = t.world.Spawn(
				Ent(
					"Hero",
					[Comp( CharacterBody )],
					{ coordinateVersion: 1, position: [0, 1, 0] },
				),
			);
			t.world.FlushLifecycle();
			t.Commands();
			const body = e.GetComponent( CharacterBody )!;

			body.Velocity.Set( 0, -30, 0 );
			body.Teleport( new FVec3( 5, 6, 7 ) );
			expect( body.Velocity.ToTuple() ).toEqual( [0, 0, 0] );
			expect( e.Transform.Position.ToTuple() ).toEqual( [5, 6, 7] );
			expect(
				find( t.Commands(), EPhysOpType.SetPose )[0]!.transform
					.slice( 0, 3 ),
			).toEqual( [5, 7, -6] );

			body.Velocity.Set( 1, 2, 3 );
			body.TeleportLegacy( new FVec3( 7, 11, 13 ) );
			expect( body.Velocity.ToTuple() ).toEqual( [0, 0, 0] );
			expect( e.Transform.Position.ToTuple() ).toEqual( [7, -13, 11] );
			expect(
				find( t.Commands(), EPhysOpType.SetPose )[0]!.transform
					.slice( 0, 3 ),
			).toEqual( [7, 11, 13] );

			body.Face( FQuat.FromAxisAngle( FVec3.Up(), 1 ) );
			expect( e.Transform.Rotation.Z ).toBeCloseTo( Math.sin( 0.5 ) );
		},
	);

	it(
		"tolerates having no body or character state (after a world reset)",
		() => {
			const t = MakeEngine();
			const e = t.world.Spawn( Ent( "Hero", [Comp( CharacterBody )] ) );
			t.world.FlushLifecycle();
			t.physics.RemoveBody( e.Id );
			expect( () => e.GetComponent( CharacterBody )!.OnPhysicsSync() ).not
				.toThrow();
		},
	);
} );

describe( "MoverComponent", () => {
	function Level(
		t: TestEngine,
		props: Parameters<typeof Comp<MoverComponent>>[1] = {},
		withCamera = true,
	) {
		if ( withCamera ) {
			t.world.Spawn(
				Ent(
					"Camera",
					[Comp( CameraComponent, { TargetName: "Player" } )],
				),
			);
		}
		const player = t.world.Spawn(
			Ent(
				"Player",
				// the traits in TypeScript (MoveAndSlide): their maths is
				// tested here; the physics' own run of them - in the C# tests
				[Comp( MoverComponent, { MoveInPhysics: false, ...props } )],
				{
					coordinateVersion: 1,
					position: [0, 1.2, 0],
					tags: ["player"],
				},
			),
		);
		t.world.FlushLifecycle();
		t.input.CapturePlayerInput = true;
		const mover = player.GetComponent( MoverComponent )!;
		const stand = (
			velocity: [number, number, number] = [0, 0, 0],
			ground = 0,
		): void => t.Step(
			[{ id: player.Id, pos: player.LegacyTransform.Position.ToTuple() }],
			[{ id: player.Id, onFloor: true, velocity, ground }],
		);
		const lastMove = () => find( t.Commands(), EPhysOpType.MoveCharacter )
			.at( -1 )!;

		return { player, mover, stand, lastMove };
	}

	describe( "moving inside the physics step (the default)", () => {
		it(
			"hands the player to the physics with its preset and profile, and "
				+ "sends them again only when they change",
			() => {
				const t = MakeEngine();
				const { mover, stand } = Level( t, { MoveInPhysics: true } );
				expect( mover.MovesInPhysics ).toBe( true );
				const handed = find(
					t.Commands(),
					EPhysOpType.SetCharacterMover,
				);
				expect( handed ).toHaveLength( 1 );
				expect( handed[0]!.mover ).toMatchObject( {
					preset: EMovementPreset.QuakeStrafeDoom2016,
					profile: { MaxSpeed: 7, JumpHeight: 1.8 },
					doom3JumpHeightInches: 90,
				} );

				t.Press( "KeyW" );
				stand();
				const sent = t.Commands();
				expect( find( sent, EPhysOpType.SetCharacterMover ) )
					.toHaveLength( 0 );
				const intent = find( sent, EPhysOpType.CharacterIntent )[0]!;
				expect( intent.wish[2] ).toBeLessThan( 0 );
				expect( intent.velocity ).toBeUndefined();
				expect( find( sent, EPhysOpType.MoveCharacter ) )
					.toHaveLength( 0 );

				// a sprint changes the profile: sent again
				mover.Profile!.MaxSpeed = 14;
				stand();
				expect( find( t.Commands(), EPhysOpType.SetCharacterMover )[0]!
					.mover?.profile.MaxSpeed ).toBe( 14 );
			},
		);

		it( "takes the noclip along, with the walking layer kept", () => {
			const t = MakeEngine();
			const { mover, stand } = Level( t, { MoveInPhysics: true } );
			stand();
			mover.SetNoclip( true );
			stand();
			expect( find( t.Commands(), EPhysOpType.CharacterIntent ).at( -1 )!
				.noclip ).toBe( true );
			// the noclip's layer (None) is not the one handed to the physics
			mover.Profile!.AirControl = 1;
			stand();
			expect( find( t.Commands(), EPhysOpType.SetCharacterMover )[0]!
				.mover?.layer ).toBe( ECollisionLayer.Character );
		} );

		it( "a Custom mode takes it back to the traits here", () => {
			const t = MakeEngine();
			const { mover, stand } = Level( t, { MoveInPhysics: true } );
			stand( [2, 0, 0] );
			t.Commands();
			mover.SetMovementMode( EMovementPreset.Custom );
			expect( mover.MovesInPhysics ).toBe( false );
			const sent = t.Commands();
			expect( find( sent, EPhysOpType.SetCharacterMover )[0]!.mover )
				.toBeNull();
			stand( [2, 0, 0] );
			expect( find( t.Commands(), EPhysOpType.MoveCharacter ) )
				.toHaveLength( 1 );
		} );
	} );

	it(
		"creates the stock profile (jump height 1.8) unless one is given, and "
			+ "starts in QuakeStrafeDoom2016",
		() => {
			const t = MakeEngine();
			const { mover } = Level( t );
			expect( mover.Profile )
				.toMatchObject( { JumpHeight: 1.8, MaxSpeed: 7 } );
			expect( mover.CurrentMode )
				.toBe( EMovementPreset.QuakeStrafeDoom2016 );

			const custom = new MProfile();
			const t2 = MakeEngine();
			expect(
				Level(
					t2,
					{ Profile: custom, InitialMode: EMovementPreset.Hybrid },
				).mover.Profile,
			).toBe( custom );
		},
	);

	it(
		"W runs the player forward (+Y, camera-relative), D to the right, S "
			+ "back, A left",
		() => {
			const t = MakeEngine();
			const { mover, stand, lastMove } = Level( t );

			for ( const [key, axis, sign] of [
				["KeyW", 2, -1],
				["KeyS", 2, 1],
				["KeyD", 0, 1],
				["KeyA", 0, -1],
			] as const ) {
				t.Press( key );
				stand();
				stand();
				stand();
				const velocity = lastMove().velocity;
				expect( Math.sign( velocity[axis] ) ).toBe( sign );
				const nativeAxis = axis === 2 ? 1 : 0;
				const nativeSign = axis === 2 ? -sign : sign;
				expect( Math.sign( mover.Velocity.ToTuple()[nativeAxis]! ) )
					.toBe( nativeSign );
				t.Release( key );
				for ( let i = 0; i < 60; i++ ) {
					stand();
				} // friction brings it to a halt before the next key
			}
		},
	);

	it( "without a camera it steers along the world axes", () => {
		const t = MakeEngine();
		const { stand, lastMove } = Level( t, {}, false );
		t.Press( "KeyW" );
		stand();
		stand();
		expect( lastMove().velocity[2] ).toBeLessThan( 0 );
	} );

	it(
		"without a camera, WASD walks Blender ground axes and faces that way",
		() => {
			const t = MakeEngine();
			const { player, mover, stand, lastMove } = Level( t, {}, false );
			// Vec3.Forward / Right are the oracle. The wire is their legacy
			// image (BlenderToLegacyVector), not a second steering formula.
			const forward = FVec3.Forward();
			const cases: ReadonlyArray<readonly [string, FVec3]> = [
				["KeyW", forward],
				["KeyS", new FVec3( 0, -1, 0 )],
				["KeyD", FVec3.Right()],
				["KeyA", new FVec3( -1, 0, 0 )],
			];

			for ( const [key, wish] of cases ) {
				t.Press( key );
				for ( let i = 0; i < 30; i++ ) {
					stand();
				}

				const velocity = mover.Velocity;
				expect( velocity.Z ).toBeCloseTo( 0, 5 );
				const horizontal = new FVec3( velocity.X, velocity.Y, 0 );
				expect( horizontal.Length() ).toBeGreaterThan( 1 );
				expect( horizontal.Normalized().Dot( wish ) )
					.toBeGreaterThan( 0.9 );

				const wire = lastMove().velocity;
				const legacy = BlenderToLegacyVector( velocity.ToTuple() );
				expect( wire[0] ).toBeCloseTo( legacy[0]!, 5 );
				expect( wire[1] ).toBeCloseTo( legacy[1]!, 5 );
				expect( wire[2] ).toBeCloseTo( legacy[2]!, 5 );

				const facing = player.Transform.Rotation.Rotate( forward );
				const faced = new FVec3( facing.X, facing.Y, 0 );
				expect( facing.Z ).toBeCloseTo( 0, 5 );
				expect( faced.Normalized().Dot( wish ) )
					.toBeGreaterThan( 0.9 );

				t.Release( key );
				for ( let i = 0; i < 60; i++ ) {
					stand();
				}
			}
		},
	);

	it(
		"feeds the plane-clipped velocity from the last move back into the "
			+ "motor",
		() => {
			const t = MakeEngine();
			const { stand, lastMove } = Level( t );
			stand(); // first tick: no result yet
			// the simulation says: slid into a wall, 0.5 m/s left along +X
			stand( [0.5, 0, 0] );
			// (commands are drained when read: look at them once)
			const velocity = lastMove().velocity;
			expect( velocity[0] ).toBeLessThanOrEqual( 0.5 );
			expect( velocity[0] ).toBeGreaterThan( 0 );
		},
	);

	it(
		"jumps on Space (jump height from the profile) and applies gravity in "
			+ "the air",
		() => {
			const t = MakeEngine();
			const { player, stand, lastMove } = Level( t );
			stand();
			t.Press( "Space" );
			stand();
			expect( lastMove().velocity[1] ).toBeGreaterThan( 5 );

			t.Release( "Space" );
			// The simulation reports the player in the air, still rising at 2
			// m/s: gravity takes some of that away.
			t.Step(
				[{ id: player.Id, pos: [0, 3, 0] }],
				[{ id: player.Id, onFloor: false, velocity: [0, 2, 0] }],
			);
			const velocity = lastMove().velocity[1]!;
			expect( velocity ).toBeLessThan( 2 );
			expect( velocity ).toBeCloseTo( 2 - 20 / 60, 5 );
		},
	);

	it( "jump and noclip follow the named actions", () => {
		const t = MakeEngine();
		const { mover, stand, lastMove } = Level( t, {
			JumpAction: "Sprint",
			NoclipAction: "Fire",
		} );
		stand();
		t.Press( "Space" );
		stand();
		expect( lastMove().velocity[1] ).toBeLessThan( 1 );
		t.Release( "Space" );
		t.Press( "ShiftLeft" );
		stand();
		expect( lastMove().velocity[1] ).toBeGreaterThan( 5 );
		t.Release( "ShiftLeft" );

		t.Press( "KeyN" );
		t.Frame();
		t.Release( "KeyN" );
		expect( mover.IsNoclip ).toBe( false );
		t.Press( "Mouse0" );
		t.Frame();
		t.Release( "Mouse0" );
		expect( mover.IsNoclip ).toBe( true );
	} );

	it(
		"keys 1-5 switch the movement mode (and choosing the current one "
			+ "changes nothing)",
		() => {
			const t = MakeEngine();
			const { mover } = Level( t );

			for ( const [key, mode] of [
				["Digit1", EMovementPreset.Quake],
				["Digit2", EMovementPreset.Realistic],
				["Digit3", EMovementPreset.Hybrid],
				["Digit4", EMovementPreset.Doom3],
				["Digit5", EMovementPreset.QuakeStrafeDoom2016],
			] as const ) {
				t.Press( key );
				t.Frame();
				t.Release( key );
				expect( mover.CurrentMode ).toBe( mode );
			}
			mover.SetMovementMode( EMovementPreset.QuakeStrafeDoom2016 );
			expect( mover.CurrentMode )
				.toBe( EMovementPreset.QuakeStrafeDoom2016 );
		},
	);

	it(
		"a rebound preset action chooses the mode and the old digit does not",
		() => {
			const t = MakeEngine();
			const { mover } = Level( t );

			t.input.Map.Rebind( "PresetQuake", "KeyboardPrimary", "KeyP" );
			t.Press( "Digit1" );
			t.Frame();
			t.Release( "Digit1" );
			expect( mover.CurrentMode )
				.toBe( EMovementPreset.QuakeStrafeDoom2016 );
			t.Press( "KeyP" );
			t.Frame();
			t.Release( "KeyP" );
			expect( mover.CurrentMode ).toBe( EMovementPreset.Quake );
		},
	);

	it( "Doom3 mode jumps to Doom3JumpTraitHeight inches", () => {
		const t = MakeEngine();
		const { mover, stand, lastMove } = Level(
			t,
			{ InitialMode: EMovementPreset.Doom3, Doom3JumpTraitHeight: 90 },
		);
		expect( mover.CurrentMode ).toBe( EMovementPreset.Doom3 );
		stand();
		t.Press( "Space" );
		stand();
		expect( lastMove().velocity[1] )
			.toBeCloseTo( Math.sqrt( 2 * 90 * 0.0254 * 20 ), 4 );
	} );

	it(
		"Custom mode runs the subclass's trait list (default: Doom3-style "
			+ "jump, friction, accelerate, gravity, strafing)",
		() => {
			const t = MakeEngine();
			const { mover, stand, lastMove } = Level(
				t,
				{
					InitialMode: EMovementPreset.Custom,
					Doom3JumpTraitHeight: 48,
				},
			);
			expect( mover.CurrentMode ).toBe( EMovementPreset.Custom );
			stand();
			t.Press( "Space" );
			stand();
			expect( lastMove().velocity[1] )
				.toBeCloseTo( Math.sqrt( 2 * 48 * 0.0254 * 20 ), 4 );
		},
	);

	it(
		"an unknown mode has no traits: nothing accelerates and nothing falls",
		() => {
			const t = MakeEngine();
			const { player, mover, lastMove, stand } = Level( t );
			mover.SetMovementMode( 99 as EMovementPreset );
			t.Step(
				[{ id: player.Id, pos: [0, 5, 0] }],
				[{ id: player.Id, onFloor: false }],
			);
			stand();
			expect( lastMove().velocity ).toEqual( [0, 0, 0] );
		},
	);

	it( "turns the visual towards the direction of travel", () => {
		const t = MakeEngine();
		const { player, stand } = Level( t );
		t.Press( "KeyD" );
		for ( let i = 0; i < 90; i++ ) {
			stand();
		}
		const facing = player.LegacyTransform.Rotation.Rotate(
			FVec3.LegacyForward(),
		);
		expect( facing.X ).toBeGreaterThan( 0.95 );

		t.Release( "KeyD" );
		const before = player.LegacyTransform.Rotation.ToTuple();

		for ( let i = 0; i < 20; i++ ) {
			stand();
		}
		// no input: no turning
		expect( player.LegacyTransform.Rotation.ToTuple() ).toEqual( before );
	} );

	describe( "noclip", () => {
		it(
			"N toggles it: collisions off (layer None), no gravity, and back "
				+ "again with momentum cleared",
			() => {
				const t = MakeEngine();
				const { mover, stand, lastMove } = Level( t );
				stand();
				t.Press( "KeyN" );
				t.Frame();
				t.Release( "KeyN" );
				expect( mover.IsNoclip ).toBe( true );
				expect( mover.Layer ).toBe( ECollisionLayer.None );

				mover.SetNoclip( true ); // already on: nothing changes
				stand();
				expect( find( [lastMove()], EPhysOpType.MoveCharacter )[0] )
					.toMatchObject(
						{ layer: ECollisionLayer.None, velocity: [0, 0, 0] },
					);

				t.Press( "KeyN" );
				t.Frame();
				expect( mover.IsNoclip ).toBe( false );
				expect( mover.Layer ).toBe( ECollisionLayer.Character );
				expect( mover.Velocity.ToTuple() ).toEqual( [0, 0, 0] );
			},
		);

		it( "flies along the camera direction, pitch included", () => {
			const t = MakeEngine();
			const { mover, stand, lastMove } = Level( t );
			t.world.FindByName( "Camera" )!
				.GetComponent( CameraComponent )!.Pitch = 45;
			mover.SetNoclip( true );

			t.Press( "KeyW" );
			stand();
			const velocity = lastMove().velocity;
			// looking up 45 degrees: climbing
			expect( velocity[1] ).toBeGreaterThan( 5 );
			expect( Math.hypot( ...velocity ) )
				.toBeCloseTo( mover.NoclipSpeed );

			t.Release( "KeyW" );
			stand();
			expect( lastMove().velocity ).toEqual( [0, 0, 0] );
		} );

		it( "without a camera it flies in the world XZ plane", () => {
			const t = MakeEngine();
			const { mover, stand, lastMove } = Level( t, {}, false );
			mover.SetNoclip( true );
			t.Press( "KeyD" );
			stand();
			expect( lastMove().velocity[0] ).toBeCloseTo( mover.NoclipSpeed );
		} );
	} );

	describe( "HUD", () => {
		it( "shows mode, speed and what it stands on", () => {
			const t = MakeEngine();
			const floor = t.world.Spawn( Ent( "Floor", [] ) );
			const { stand } = Level( t );
			stand( [3, 0, 4], floor.Id );
			stand( [3, 0, 4], floor.Id );
			t.Frame();
			t.engine.Ui.Flush( 1000 );

			const lines = ( t.uiMessages( EUiMsg.Hud )
				.at( -1 ) as { lines: string[]; } ).lines;
			expect( lines ).toContain( "Mode: QuakeStrafeDoom2016" );
			const speed = lines.find( ( l ) => l.startsWith( "Speed: " ) )!;
			// the traits' friction trims the 5 m/s the simulation reported
			expect( Number( speed.match( /^Speed: ([\d.]+) m\/s/ )![1] ) )
				.toBeGreaterThan( 1 );
			expect( lines ).toContain( "Floor: Floor" );
		} );

		it(
			"says 'yes' for an unnamed ground, 'air' when airborne, and marks "
				+ "noclip",
			() => {
				const t = MakeEngine();
				const { player, mover, stand } = Level( t );
				stand( [0, 0, 0], 12345 ); // ground id nobody knows
				stand( [0, 0, 0], 12345 );
				t.Frame();
				t.engine.Ui.Flush( 1000 );
				expect(
					( t.uiMessages( EUiMsg.Hud )
						.at( -1 ) as { lines: string[]; } ).lines,
				).toContain( "Floor: yes" );

				t.Step(
					[{ id: player.Id, pos: [0, 4, 0] }],
					[{ id: player.Id, onFloor: false }],
				);
				mover.SetNoclip( true );
				t.Frame();
				t.engine.Ui.Flush( 2000 );
				const lines = ( t.uiMessages( EUiMsg.Hud )
					.at( -1 ) as { lines: string[]; } ).lines;
				expect( lines ).toContain( "Floor: air" );
				expect( lines )
					.toContain( "Mode: QuakeStrafeDoom2016  (NOCLIP)" );
			},
		);

		it( "ShowHud = false keeps the HUD empty", () => {
			const t = MakeEngine();
			Level( t, { ShowHud: false } );
			t.Frame();
			t.engine.Ui.Flush( 1000 );
			expect( t.uiMessages( EUiMsg.Hud ) ).toEqual( [] );
		} );
	} );
} );

describe( "CameraComponent", () => {
	function Rig(
		props: Parameters<typeof Comp<CameraComponent>>[1] = {},
		withPlayer = true,
	) {
		const t = MakeEngine();
		const player = withPlayer
			? t.world.Spawn(
				Ent(
					"Player",
					[],
					{ coordinateVersion: 1, position: [0, 1, 0] },
				),
			)
			: null;
		const camera = t.world.Spawn(
			Ent(
				"Camera",
				[Comp( CameraComponent, props )],
				{ coordinateVersion: 1, position: [7, 7, 7] },
			),
		);
		t.world.FlushLifecycle();
		t.input.CapturePlayerInput = true;
		return {
			t,
			player,
			camera,
			component: camera.GetComponent( CameraComponent )!,
		};
	}
	const look = ( t: TestEngine, dx: number, dy: number ): void => {
		t.input.Handle( { kind: EInputEvtType.PointerMove, dx, dy } ); t.Frame();
	};

	it(
		"with mouse look off (a top-down camera) the view keeps its set angle; "
			+ "the mouse is still consumed",
		() => {
			const { t, component } = Rig(
				{ LookEnabled: false, Yaw: 0, Pitch: -60 },
			);
			look( t, 200, -50 );
			expect( [component.Yaw, component.Pitch] ).toEqual( [0, -60] );
			component.LookEnabled = true;
			look( t, 0, 0 ); // nothing saved up from before
			expect( [component.Yaw, component.Pitch] ).toEqual( [0, -60] );
		},
	);

	it( "registers itself as the main camera", () => {
		const { t, component } = Rig();
		expect( t.engine.Render.MainCamera ).toBe( component );
	} );

	it(
		"mouse look: right turns right (yaw decreases), up looks up, pitch is "
			+ "clamped",
		() => {
			const { t, component } = Rig( { MouseSensitivity: 0.5 } );
			look( t, 20, 0 );
			expect( component.Yaw ).toBe( -10 );
			look( t, 0, -10 );
			expect( component.Pitch ).toBe( 5 );
			look( t, 0, -1000 );
			expect( component.Pitch ).toBe( 85 );
			look( t, 0, 5000 );
			expect( component.Pitch ).toBe( -85 );
		},
	);

	it( "V toggles first/third person", () => {
		const { t, component } = Rig();
		t.Press( "KeyV" );
		t.Frame();
		expect( component.ThirdPerson ).toBe( true );
		t.Release( "KeyV" );
		t.Press( "KeyV" );
		t.Frame();
		expect( component.ThirdPerson ).toBe( false );
	} );

	it(
		"first person: the pose is at the target's eye, looking where "
			+ "yaw/pitch say",
		() => {
			const { component } = Rig( { EyeHeight: 0.6, FovDegrees: 90 } );
			component.Yaw = 90;
			const pose = component.GetPose( 1 );
			expect( pose.transform.slice( 0, 3 ) ).toEqual( [0, 0, 1.6] );
			expect( pose.fov ).toBeCloseTo( Math.PI / 2 );

			const forward = component.GetForwardDirection();
			// yaw +90 degrees turns the view to -X
			expect( forward.X ).toBeCloseTo( -1 );
			// facing -X, your right hand points to +Y
			expect( component.GetRightDirection().Y ).toBeCloseTo( 1 );
		},
	);

	it( "without a target the camera stays at its own position", () => {
		const { component } = Rig(
			{ TargetName: "Nobody", ThirdPerson: true },
			false,
		);
		component.Update( 1 / 60 ); // third person but no target: no query
		// own position, the full arm length behind it
		expect( component.GetPose( 0 ).transform.slice( 0, 3 ) )
			.toEqual( [7, -11, 7] );
	} );

	describe( "third person spring arm", () => {
		it(
			"asks the physics world how far back it can go, and uses the "
				+ "answer (margin included)",
			async () => {
				const { t, component } = Rig(
					{ ThirdPerson: true, ArmLength: 4, ArmMargin: 0.05 },
				);
				t.Frame();
				const query = find( t.Commands(), EPhysOpType.Query )[0]!;
				expect( query.query )
					.toMatchObject(
						{
							type: EPhysQueryType.SweepSphere,
							maxDistance: 4,
							layer: ECollisionLayer.Character,
							mask: ECollisionLayer.World,
						},
					);

				t.Frame(); // still waiting: no second question
				expect( find( t.Commands(), EPhysOpType.Query ) )
					.toHaveLength( 0 );

				t.physics.HandleMessage(
					Answer( {
						queryId: query.queryId,
						result: {
							hit: true,
							position: [0, 0, 0],
							point: [0, 0, 0],
							normal: [0, 0, 1],
							distance: 1.5,
							hitEntityId: 1,
						},
					} ),
				);
				await settle();
				// eye at y = 0, the arm 1.5 - margin 0.05 behind it (yaw 0: -Y)
				expect( component.GetPose( 0 ).transform[1] )
					.toBeCloseTo( -1.45 );
			},
		);

		it( "with nothing behind it, the full arm length is used", async () => {
			const { t, component } = Rig( { ThirdPerson: true, ArmLength: 4 } );
			t.Frame();
			const query = find( t.Commands(), EPhysOpType.Query )[0]!;
			t.physics.HandleMessage(
				Answer( {
					queryId: query.queryId,
					result: {
						hit: false,
						position: [0, 0, 0],
						point: [0, 0, 0],
						normal: [0, 1, 0],
						distance: 4,
						hitEntityId: 0,
					},
				} ),
			);
			await settle();
			expect( component.GetPose( 0 ).transform[1] ).toBeCloseTo( -4 );
		} );

		it(
			"a hit right at the player's back clamps the arm at zero",
			async () => {
				const { t, component } = Rig(
					{ ThirdPerson: true, ArmMargin: 0.05 },
				);
				t.Frame();
				const query = find( t.Commands(), EPhysOpType.Query )[0]!;
				t.physics.HandleMessage(
					Answer( {
						queryId: query.queryId,
						result: {
							hit: true,
							position: [0, 0, 0],
							point: [0, 0, 0],
							normal: [0, 0, 1],
							distance: 0.01,
							hitEntityId: 1,
						},
					} ),
				);
				await settle();
				expect( component.GetPose( 0 ).transform[1] ).toBeCloseTo( 0 );
			},
		);

		it(
			"switching back to first person pulls the camera into the head",
			() => {
				const { t, component } = Rig( { ThirdPerson: true } );
				component.ThirdPerson = false;
				t.Frame();
				expect( component.GetPose( 0 ).transform.slice( 0, 3 ) )
					.toEqual( [0, 0, 2.6] );
			},
		);
	} );

	it( "FixedCamera registers itself and looks at its target", () => {
		const t = MakeEngine();
		const e = t.world.Spawn(
			Ent(
				"Camera",
				[
					Comp(
						FixedCamera,
						{ LookAt: [0, 10, 0], FovDegrees: 45 },
						{ coordinateVersion: 2 },
					),
				],
				{ coordinateVersion: 1, position: [0, 0, 0] },
			),
		);
		t.world.FlushLifecycle();
		const camera = e.GetComponent( FixedCamera )!;
		expect( t.engine.Render.MainCamera ).toBe( camera );

		const pose = camera.GetPose( 0 );
		expect( pose.fov ).toBeCloseTo( Math.PI / 4 );
		expect(
			FQuat.FromTuple(
				[
					pose.transform[3],
					pose.transform[4],
					pose.transform[5],
					pose.transform[6],
				],
			).Rotate( FVec3.Forward() ).Y,
		).toBeCloseTo( 1 );
	} );

	it(
		"FixedCamera keeps its pose while nothing it is made of changes",
		() => {
			const t = MakeEngine();
			const e = t.world.Spawn(
				Ent(
					"Camera",
					[
						Comp(
							FixedCamera,
							{ LookAt: [0, 10, 0] },
							{ coordinateVersion: 2 },
						),
					],
				),
			);
			t.world.FlushLifecycle();
			const camera = e.GetComponent( FixedCamera )!;
			const first = camera.GetPose( 0 );
			expect( camera.GetPose( 0 ) ).toBe( first );

			// each thing it is made of, changed in turn, makes a new pose
			const p = e.Transform.Position;
			const changes: ( () => void )[] = [
				() => {
					p.X = 1;
				}, () => {
					p.Y = 1;
				}, () => {
					p.Z = 1;
				},
				() => {
					camera.LookAt = [1, 0, -10];
				},
				() => {
					camera.LookAt = [1, 1, -10];
				},
				() => {
					camera.LookAt = [1, 1, -9];
				},
				() => {
					camera.FovDegrees = 30;
				},
			];
			let last = first;

			for ( const change of changes ) {
				change();
				const pose = camera.GetPose( 0 );
				expect( pose ).not.toBe( last );
				expect( camera.GetPose( 0 ) ).toBe( pose );
				last = pose;
			}
			expect( last.transform.slice( 0, 3 ) ).toEqual( [1, 1, 1] );
		},
	);
} );

class HitRecorder extends Component implements IProjectileHitListener {
	public readonly hits: {
		point: number[];
		normal: number[];
		entity: string | undefined;
	}[] = [];

	public OnProjectileHit(
		point: FVec3,
		normal: FVec3,
		hit: Entity | undefined,
	): void {
		this.hits.push(
			{
				point: point.ToTuple(),
				normal: normal.ToTuple(),
				entity: hit?.Name,
			},
		);
	}
}

describe( "Projectile", () => {
	function Shot( props: Parameters<typeof Comp<Projectile>>[1] = {} ) {
		const t = MakeEngine();
		const wall = t.world.Spawn( Ent( "Wall", [] ) );
		const bullet = t.world.Spawn(
			Ent(
				"Bullet",
				[
					Comp( Projectile, { Radius: 0.1, ...props } ),
					Comp( HitRecorder ),
				],
				{ coordinateVersion: 1, position: [0, 0, 0] },
			),
		);
		t.world.FlushLifecycle();
		const projectile = bullet.GetComponent( Projectile )!;
		projectile.Velocity.Set( 0, 50, 0 );
		const answer = async (
			result: Partial<
				{
					hit: boolean;
					position: number[];
					point: number[];
					normal: number[];
					hitEntityId: number;
				}
			>,
		): Promise<void> => {
			const query = find( t.Commands(), EPhysOpType.Query )[0]!;
			t.physics.HandleMessage(
				Answer( {
					queryId: query.queryId,
					result: {
						hit: false,
						position: [0, 0, -1],
						point: [0, 0, 0],
						normal: [0, 1, 0],
						hitEntityId: 0,
						...result,
					} as never,
				} ),
			);
			await settle();
		};

		return {
			t,
			wall,
			bullet,
			projectile,
			answer,
			recorder: bullet.GetComponent( HitRecorder )!,
		};
	}

	it(
		"is a small kinematic sphere on the Projectile layer that only sees "
			+ "the world",
		() => {
			const { t } = Shot();
			const spawn = find( t.Commands(), EPhysOpType.SpawnBody )[0]!;
			expect( spawn )
				.toMatchObject(
					{
						bodyType: EPhysBodyType.Kinematic,
						objectKind: EPhysObjectKind.Projectile,
						layer: ECollisionLayer.Projectile,
						mask: ECollisionLayer.World,
					},
				);
			expect( spawn.shape ).toEqual( Shapes.Sphere( 0.1 ) );
		},
	);

	it(
		"sweeps along its velocity each step and moves to where the sweep "
			+ "ended",
		async () => {
			const { t, bullet, answer } = Shot();
			t.Step();
			await answer( { hit: false, position: [0, 0, -0.8] } );

			expect( bullet.LegacyTransform.Position.Z ).toBeCloseTo( -0.8 );
			expect( find( t.Commands(), EPhysOpType.SetPose )[0]!.transform[2] )
				.toBeCloseTo( -0.8 );
		},
	);

	it(
		"only one sweep is in flight; time that passes meanwhile is swept in "
			+ "the next one",
		async () => {
			const { t, answer } = Shot();
			t.Step();
			t.Step();
			t.Step();
			const first = find( t.Commands(), EPhysOpType.Query );
			expect( first ).toHaveLength( 1 );
			expect( first[0]!.query )
				.toMatchObject(
					{ type: EPhysQueryType.SweepProjectile, dt: 1 / 60 },
				);

			t.Step();
			t.physics.HandleMessage(
				Answer( {
					queryId: first[0]!.queryId,
					result: {
						hit: false,
						position: [0, 0, -1],
						point: [0, 0, 0],
						normal: [0, 1, 0],
						hitEntityId: 0,
					},
				} ),
			);
			await settle();
			t.Step();
			const next = find( t.Commands(), EPhysOpType.Query );
			expect( next ).toHaveLength( 1 );
			// the three steps that went by while waiting + this one
			expect( ( next[0]!.query as { dt: number; } ).dt )
				.toBeCloseTo( 4 / 60 );
			void answer;
		},
	);

	it(
		"on a hit it stops, tells the listeners once with the "
			+ "point/normal/entity, and destroys itself",
		async () => {
			const { t, wall, bullet, recorder, answer } = Shot();
			t.Step();
			await answer(
				{
					hit: true,
					position: [0, 0, -2],
					point: [0, 0, -2.1],
					normal: [0, 0, 1],
					hitEntityId: wall.Id,
				},
			);

			expect( recorder.hits )
				.toEqual(
					[
						{
							point: [0, 2.1, 0],
							normal: [0, -1, 0],
							entity: "Wall",
						},
					],
				);
			expect( bullet.IsDestroyed ).toBe( true );

			t.Step();
			t.world.FlushDestroyed();
			expect( recorder.hits ).toHaveLength( 1 );
		},
	);

	it(
		"DestroyOnHit = false keeps the projectile alive but resolved (no more "
			+ "sweeps, no second hit)",
		async () => {
			const { t, bullet, recorder, answer } = Shot(
				{ DestroyOnHit: false },
			);
			t.Step();
			// an entity that no longer exists
			await answer( { hit: true, hitEntityId: 99999 } );

			expect( recorder.hits ).toHaveLength( 1 );
			expect( recorder.hits[0]!.entity ).toBeUndefined();
			expect( bullet.IsDestroyed ).toBe( false );

			t.Step();
			expect( find( t.Commands(), EPhysOpType.Query ) ).toHaveLength( 0 );
		},
	);

	it( "falls under gravity when asked to", () => {
		const { t, projectile } = Shot( { ApplyGravity: true, Gravity: -10 } );
		t.Step();
		expect( projectile.Velocity.Z ).toBeCloseTo( -10 / 60 );
	} );

	it( "expires after MaxLifetimeSeconds", () => {
		const { t, bullet } = Shot( { MaxLifetimeSeconds: 0.05 } );
		t.Step();
		t.Step();
		t.Step();
		t.Step();
		expect( bullet.IsDestroyed ).toBe( true );
	} );

	it( "ignores an answer that arrives after it was destroyed", async () => {
		const { t, bullet, recorder, answer } = Shot();
		t.Step();
		bullet.Destroy();
		t.world.FlushDestroyed();
		await answer( { hit: true, position: [0, 0, -2], hitEntityId: 1 } );
		expect( recorder.hits ).toEqual( [] );
	} );
} );

describe( "component base class", () => {
	it( "every hook exists and does nothing by default", () => {
		class Bare extends Component {
		}
		const t = MakeEngine();
		const e = t.world.Spawn( Ent( "Bare", [Comp( Bare )] ) );
		const c = e.GetComponent( Bare )!;
		const other = t.world.Spawn( Ent( "Other", [] ) );
		expect( () => {
			c.Awake(); c.Start(); c.Update( 0 ); c.OnPhysicsUpdate( 0 );
			c.OnInputUpdate( t.input, 0 ); c.OnUIUpdate( t.engine.Ui, 0 );
			c.OnCollisionEnter( other ); c.OnCollisionExit( other );
			c.OnTriggerEnter( other ); c.OnTriggerExit( other ); c.OnDestroy();
			c.OnPhysicsSync();
		} ).not.toThrow();
		expect( c.Enabled ).toBe( true );
		expect( c.LegacyTransform ).toBe( e.LegacyTransform );
		expect( c.Engine ).toBe( t.engine );
		void vi;
	} );
} );

it( "preserves the legacy component constructor", async () => {
	const api = await import( "../Source/Engine/Core/Component" );
	expect( api.Component ).toBe( api.CComponent );
} );
