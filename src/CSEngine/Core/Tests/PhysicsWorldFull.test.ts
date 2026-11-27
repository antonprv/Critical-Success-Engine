// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Answers } from "./SentCommands";
import { describe, expect, it, vi } from "vitest";
import { CSPhysicsWorldBridge } from "../Source/Workers/Physics/PhysicsWorld";
import { BridgeView } from "./helpers";
import type {
	IPhysicsBridgeExports,
} from "../Source/Workers/Physics/PhysicsBridgeContract";
import {
	EPhysBodyType,
	EPhysObjectKind,
	EPhysOpType,
	EPhysQueryType,
	EPhysShape,
	EPhysState,
} from "../Source/Workers/Common/CommonEnums";
import type {
	FPhysicsCommand,
	FPhysicsShapeDescriptor,
	FPhysicsToGameLogicMessage,
} from "../Source/Workers/Protocol/PhysicsGameLogicProtocol";
import { BODY_STRIDE } from "../Source/Workers/Protocol/TransformProtocol";
import {
	PhysicsCommandWriter,
} from "../Source/Workers/Protocol/PhysicsCommandBuffer";
import { SilenceConsole } from "./helpers";

type Fn = ReturnType<typeof vi.fn>;
type FakeBridge = Record<keyof IPhysicsBridgeExports, Fn>;

function MakeBridge(): FakeBridge {
	let id = 1;
	const next = (): number => id++;
	const query = new Float64Array( 12 );

	return {
		CreateWorld: vi.fn(), DestroyWorld: vi.fn(),
		CreateWorldZUp: vi.fn(),
		AddBoxShape: vi.fn( next ), AddSphereShape: vi.fn( next ),
		AddCapsuleShape: vi.fn( next ), AddCylinderShape: vi.fn( next ),
		AddConvexHullShape: vi.fn( () => [next(), 0, 0, 0] ),
		AddTriangleMeshShape: vi.fn( next ),
		ChunkBuffer: vi.fn( ( bytes: number ) => {
			const memory = new Uint8Array( bytes );

			return {
				memory,
				length: bytes,
				set: ( source: Uint8Array, offset = 0 ) => memory.set(
					source,
					offset,
				),
				dispose: vi.fn(),
			};
		} ),
		AddIndexedMeshShape: vi.fn( next ),
		RemoveShape: vi.fn(),
		SetStaticShape: vi.fn(),
		SurfaceChanged: vi.fn(),
		AddDynamicBody: vi.fn( next ), AddKinematicBody: vi.fn( next ),
		AddStaticBody: vi.fn( next ),
		RemoveBody: vi.fn(), RemoveStatic: vi.fn(),
		BodyExists: vi.fn( () => true ),
		GetBodyPose: vi.fn( () => [0, 0, 0, 0, 0, 0, 1] ), SetBodyPose: vi.fn(),
		SetAwakeState: vi.fn(), GetAwakeState: vi.fn( () => true ),
		GetLinearVelocity: vi.fn( () => [0, 0, 0] ), SetLinearVelocity: vi.fn(),
		GetAngularVelocity: vi.fn( () => [0, 0, 0] ),
		SetAngularVelocity: vi.fn(),
		SetKinematicTarget: vi.fn(),
		ApplyImpulse: vi.fn(),
		MoveCharacter: vi.fn( () => [0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0] ),
		// the answers go into the query area, as the bridge's do
		SweepProjectile: vi.fn( () => query.set(
			[1, 1, 2, 3, 4, 5, 6, 0, 1, 0, 7, 0],
		) ),
		SweepSphereCast: vi.fn( () => query.set(
			[1, 1, 2, 3, 4, 5, 6, 0, 1, 0, 9, 8],
		) ),
		QueryResult: vi.fn( () => query ),
		Step: vi.fn( () => BridgeView( new Float64Array( 0 ) ) ),
		GetLastOverlapEvents: vi.fn( () => BridgeView( new Int32Array( 0 ) ) ),
		GetStepPhases: vi.fn( () => BridgeView( new Float64Array( [1, 2] ) ) ),
	} as FakeBridge;
}

const Identity: [number, number, number, number, number, number, number] = [
	0,
	0,
	0,
	0,
	0,
	0,
	1,
];
const Box: FPhysicsShapeDescriptor = { shape: EPhysShape.Box, size: [1, 1, 1] };
const Capsule: FPhysicsShapeDescriptor = {
	shape: EPhysShape.Capsule,
	radius: 0.5,
	cylinderLength: 1,
};

function Setup( renderPoses = false ) {
	const bridge = MakeBridge();
	const world = new CSPhysicsWorldBridge( bridge as unknown as IPhysicsBridgeExports, renderPoses );
	world.CreateWorld( { gravity: [0, -20, 0] } );
	const replies: FPhysicsToGameLogicMessage[] = [];
	const apply = ( ...commands: FPhysicsCommand[] ): void => (
		world.ApplyCommands( commands, ( m ) => replies.push( m ) )
	);
	const spawn = (
		entityId: number,
		bodyType: EPhysBodyType,
		shape: FPhysicsShapeDescriptor = Box,
		extra: Partial<
			Extract<FPhysicsCommand, { operation: EPhysOpType.SpawnBody; }>
		> = {},
	): void => apply(
		{
			operation: EPhysOpType.SpawnBody,
			entityId,
			bodyType,
			shape,
			transform: Identity,
			layer: 1,
			mask: -1,
			objectKind: EPhysObjectKind.Solid,
			...extra,
		},
	);

	return { bridge, world, replies, apply, spawn };
}

describe(
	"PhysicsWorld (physics worker side) - everything the commands can do",
	() => {
		it( "publishes the logical basis after batched world resets", () => {
			const { bridge, world } = Setup( true );
			expect( world.RenderPoseBasis ).toBe( "legacy" );
			const reply = vi.fn();
			const batch = new PhysicsCommandWriter();

			batch.Write( { operation: EPhysOpType.ResetWorld, settings: {
				gravity: [0, 0, -20], zUp: true,
			} } );
			batch.Sync( 5 );
			world.ApplyBatch( batch.Data, batch.Length, batch.Objects, reply );
			expect( world.RenderPoseBasis ).toBe( "blender" );
			expect( reply ).toHaveBeenCalledWith(
				{ state: EPhysState.SyncAck, token: 5 },
			);

			world.CreateWorld( {
				gravity: [0, -10, 0], zUp: true, legacyGameCoordinates: true,
			} );
			expect( world.RenderPoseBasis ).toBe( "legacy" );
			expect( bridge.CreateWorldZUp ).toHaveBeenLastCalledWith(
				0, 0, -10, 8, 1, false, 0.8, 2,
			);
		} );

		it( "rejects native Z-up when the bridge has no Z-up export", () => {
			const bridge = MakeBridge() as unknown as IPhysicsBridgeExports;
			delete bridge.CreateWorldZUp;
			const world = new CSPhysicsWorldBridge( bridge );

			expect( () => world.CreateWorld( {
				gravity: [0, 0, -10], zUp: true,
			} ) ).toThrow(
				"The physics WASM build does not support Z-up worlds.",
			);
			expect( bridge.CreateWorld ).not.toHaveBeenCalled();
			expect( world.RenderPoseBasis ).toBe( "legacy" );
		} );

		it( "uses Blender axes for character commands and the returned snapshot", () => {
			const { world, bridge, apply, spawn } = Setup();
			world.CreateWorld( { gravity: [0, 0, -20], zUp: true } );
			expect( bridge.CreateWorldZUp ).toHaveBeenCalledWith( 0, 0, -20, 8, 1, false, 0.8, 2 );
			const pitch = Math.SQRT1_2;
			spawn( 10, EPhysBodyType.Kinematic, Capsule, {
				objectKind: EPhysObjectKind.Character,
				transform: [2, 3, 4, 0, 0, 0, 1],
			} );
			expect( bridge.AddKinematicBody.mock.calls[0]?.slice( 1, 8 ) )
				.toEqual( [2, 3, 4, pitch, 0, 0, pitch] );
			expect( Array.from( new Float64Array( world.Step( 0 ).characters ) ).slice( 2, 5 ) ).toEqual( [0, 0, 1] );

			bridge.MoveCharacter.mockReturnValueOnce( [2, 4, 4, 1, 0, 0, 1, 8, 0, 6, 0] );
			apply( { operation: EPhysOpType.MoveCharacter, entityId: 10, velocity: [0, 6, 0], layer: 1, mask: -1 } );
			const step = world.Step( 1 / 60 );
			expect( bridge.MoveCharacter.mock.calls[0]?.slice( 1, 7 ) ).toEqual( [2, 3, 4, 0, 6, 0] );
			expect( bridge.SetBodyPose.mock.calls.at( -1 )?.slice( 1 ) ).toEqual( [2, 4, 4, pitch, 0, 0, pitch] );
			expect( Array.from( new Float64Array( step.characters ) ).slice( 0, 9 ) ).toEqual( [10, 1, 0, 0, 1, 8, 0, 6, 0] );
		} );

		it( "counts steps", () => {
			const { world } = Setup();
			expect( world.StepIndex ).toBe( 0 );
			world.Step( 1 / 60 );
			world.Step( 1 / 60 );
			expect( world.StepIndex ).toBe( 2 );
		} );

		it( "resets with the legacy export if a cached bridge cannot create the preferred world", () => {
			const warn = vi.spyOn( console, "warn" ).mockImplementation( () => undefined );

			try {
				const bridge = MakeBridge();
				const { CreateWorldZUp: _missing, ...legacy } = bridge;
				const world = new CSPhysicsWorldBridge( legacy as unknown as IPhysicsBridgeExports );
				world.CreateWorld( { gravity: [0, -10, 0], zUp: true, legacyGameCoordinates: true } );
				expect( bridge.CreateWorld ).toHaveBeenCalledWith( 0, -10, 0, 8, 1, false, 0.8, 2 );
			} finally {
				warn.mockRestore();
			}
		} );

		it( "uses the new coordinate basis after a reset in the batch", () => {
			const { bridge, apply } = Setup();
			const sweep: FPhysicsCommand = {
				operation: EPhysOpType.Query, queryId: 1,
				query: {
					type: EPhysQueryType.SweepSphere, origin: [2, 3, -4],
					direction: [0, 0, -1], maxDistance: 10, radius: 0.25,
					layer: 1, mask: -1,
				},
			};

			apply( sweep, {
				operation: EPhysOpType.ResetWorld,
				settings: {
					gravity: [0, -10, 0], zUp: true,
					legacyGameCoordinates: true,
				},
			}, sweep );
			expect( bridge.SweepSphereCast.mock.calls.map(
				( call ) => call.slice( 0, 6 ),
			) ).toEqual( [[2, 3, -4, 0, 0, -1], [2, 4, 3, 0, 1, 0]] );
		} );

		it( "teleports a rendered body in both coordinate bases", () => {
			const { world, bridge, apply, spawn } = Setup( true );

			for ( const legacyGameCoordinates of [false, true] ) {
				world.CreateWorld( {
					gravity: [0, -20, 0], zUp: true, legacyGameCoordinates,
				} );
				spawn( 21, EPhysBodyType.Dynamic, Box, {
					renderSlot: 2, renderVersion: 1,
				} );
				apply( {
					operation: EPhysOpType.SetPose, entityId: 21,
					transform: [2, 3, -4, 0, 0, 0, 1],
				} );
				expect( bridge.SetBodyPose.mock.calls.at( -1 )?.slice( 1, 4 ) )
					.toEqual( legacyGameCoordinates ? [2, 4, 3] : [2, 3, -4] );
				expect( Array.from( world.RenderPoses!.Data.slice( 3, 6 ) ) )
					.toEqual( [2, 3, -4] );
			}
		} );

		it( "rotates all three game axes into the solver and restores poses for both consumers", () => {
			const { world, bridge, apply, spawn, replies } = Setup( true );
			apply( {
				operation: EPhysOpType.ResetWorld,
				settings: { gravity: [1, -20, -2], zUp: true, legacyGameCoordinates: true },
			} );
			expect( bridge.CreateWorldZUp ).toHaveBeenCalledWith( 1, 2, -20, 8, 1, false, 0.8, 2 );
			const s = Math.SQRT1_2;
			spawn( 21, EPhysBodyType.Dynamic, Box, {
				transform: [2, 3, -4, 0, s, 0, s], renderSlot: 2, renderVersion: 1,
			} );
			const nativeSpawn = bridge.AddDynamicBody.mock.calls[0]!;
			expect( nativeSpawn.slice( 1, 4 ) ).toEqual( [2, 4, 3] );
			for ( const component of nativeSpawn.slice( 4, 8 ) ) {
				expect( component ).toBeCloseTo( 0.5 );
			}
			const handle = bridge.AddDynamicBody.mock.results[0]!.value;
			apply(
				{ operation: EPhysOpType.SetLinearVelocity, entityId: 21, velocity: [5, 6, -7] },
				{ operation: EPhysOpType.ApplyImpulse, entityId: 21, impulse: [1, 2, -3], offset: [4, 5, -6] },
				{ operation: EPhysOpType.Query, queryId: 1, query: {
					type: EPhysQueryType.SweepSphere, origin: [2, 3, -4], direction: [0, 0, -1],
					maxDistance: 10, radius: 0.25, layer: 1, mask: -1,
				} },
			);
			expect( bridge.SetLinearVelocity ).toHaveBeenCalledWith( handle, 5, 7, 6 );
			expect( bridge.ApplyImpulse ).toHaveBeenCalledWith( handle, 1, 3, 2, 4, 6, 5 );
			expect( bridge.SweepSphereCast.mock.calls[0]?.slice( 0, 6 ) ).toEqual( [2, 4, 3, 0, 1, 0] );
			const answer = replies.at( -1 );

			if ( answer?.state !== EPhysState.QueryResult ) {
				throw new Error( "Expected the sphere sweep result." );
			}
			expect( Array.from( answer.results.slice( 2, 11 ) ) ).toEqual( [1, 3, -2, 4, 6, -5, 0, 0, -1] );

			bridge.Step.mockReturnValueOnce( BridgeView( Float64Array.of(
				handle, 2, 4, 3, 0.5, 0.5, 0.5, 0.5, 5, 7, 6, 8, 10, 9,
			) ) );
			const snapshot = new Float64Array( world.Step( 1 / 60 ).bodies );
			expect( Array.from( snapshot.slice( 0, 4 ) ) ).toEqual( [21, 2, 3, -4] );
			expect( snapshot[5] ).toBeCloseTo( s );
			expect( Array.from( snapshot.slice( 8, 14 ) ) ).toEqual( [5, 6, -7, 8, 9, -10] );
			expect( Array.from( world.RenderPoses!.Data.slice( 3, 6 ) ) ).toEqual( [2, 3, -4] );
		} );

		it(
			"rotates every legacy command field and keeps a zero component "
				+ "at zero",
			() => {
				const { world, bridge, apply, spawn } = Setup( true );
				const profile = {
					GroundAcceleration: 1, MaxSpeed: 1, GroundFriction: 1,
					AirAcceleration: 1, AirMaxSpeed: 1, AirControl: 1,
					JumpHeight: 1, JumpBufferTime: 1, CoyoteTime: 1,
				};

				bridge.SetCharacterController = vi.fn();
				bridge.SetCharacterIntent = vi.fn();
				bridge.GetCharacterStates = vi.fn( () => BridgeView(
					new Float64Array( 0 ),
				) );
				apply( {
					operation: EPhysOpType.ResetWorld,
					settings: {
						gravity: [0, -10, 0], zUp: true,
						legacyGameCoordinates: true,
					},
				} );
				spawn( 21, EPhysBodyType.Dynamic, Box, {
					transform: [1, 2, 0, 0, 0, 0, 1],
				} );
				spawn( 30, EPhysBodyType.Kinematic, Capsule, {
					transform: [0, 1, 0, 0, 0, 0, 1],
					objectKind: EPhysObjectKind.Character,
				} );
				const dynamic = bridge.AddDynamicBody.mock.results[0]!.value;
				const character = bridge.AddKinematicBody
					.mock.results[0]!.value;
				const upright = Math.SQRT1_2;

				expect( bridge.AddDynamicBody.mock.calls[0]?.slice( 1, 4 ) )
					.toEqual( [1, 0, 2] );
				apply( {
					operation: EPhysOpType.MoveCharacter, entityId: 30,
					velocity: [0, 0, 3], layer: 1, mask: -1,
				} );
				world.Step( 1 / 60 );
				expect( bridge.MoveCharacter.mock.calls[0]?.slice( 1, 7 ) )
					.toEqual( [0, 0, 1, 0, -3, 0] );

				apply(
					{
						operation: EPhysOpType.SetPose, entityId: 21,
						transform: [4, 0, 0, 0, 0, 0, 1],
					},
					{
						operation: EPhysOpType.SetKinematicTarget, entityId: 30,
						transform: [0, 5, 0, 0, 0, 0, 1],
					},
					{
						operation: EPhysOpType.SetAngularVelocity, entityId: 21,
						velocity: [1, 0, -2],
					},
					{
						operation: EPhysOpType.SetCharacterMover, entityId: 30,
						mover: {
							preset: 1, profile, doom3JumpHeightInches: 90,
							layer: 1, mask: 1,
						},
					},
					{
						operation: EPhysOpType.CharacterIntent, entityId: 30,
						wish: [1, 0, 0], jump: false, noclip: false,
						noclipSpeed: 4, velocity: [0, 0, 2],
					},
					{
						operation: EPhysOpType.Query, queryId: 7, query: {
							type: EPhysQueryType.AwakeState, entityId: 21,
						},
					},
					{
						operation: EPhysOpType.Query, queryId: 8, query: {
							type: EPhysQueryType.SweepProjectile, entityId: 21,
							position: [0, 0, 2], velocity: [0, 1, 0], dt: 0.1,
							radius: 0.2, layer: 1, mask: -1,
						},
					},
					{
						operation: EPhysOpType.SetAwake, entityId: 21,
						awake: true,
					},
				);
				expect( bridge.SetBodyPose ).toHaveBeenCalledWith(
					dynamic, 4, 0, 0, upright, 0, 0, upright,
				);
				expect( bridge.SetKinematicTarget ).toHaveBeenCalledWith(
					character, 0, 0, 5, upright, 0, 0, upright,
				);
				expect( bridge.SetAngularVelocity ).toHaveBeenCalledWith(
					dynamic, 1, 2, 0,
				);
				expect( bridge.SetCharacterIntent ).toHaveBeenCalledWith(
					character, 1, 0, 0, false, false, 4, true, 0, -2, 0,
				);
				expect( bridge.SweepProjectile.mock.calls[0]?.slice( 0, 7 ) )
					.toEqual( [dynamic, 0, -2, 0, 0, 0, 1] );
				bridge.Step.mockReturnValueOnce( BridgeView( Float64Array.of(
					dynamic, 9, 0, 4, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0,
				) ) );
				const snapshot = new Float64Array(
					world.Step( 1 / 60 ).bodies,
				);

				expect( Array.from( snapshot.slice( 1, 4 ) ) )
					.toEqual( [9, 4, 0] );
				expect( Array.from( snapshot.slice( 8, 14 ) ) )
					.toEqual( [0, 1, 0, 0, 0, 0] );

				apply( {
					operation: EPhysOpType.SetPose, entityId: 30,
					transform: [0, 5, 0, 0, upright, 0, upright],
				} );
				expect( bridge.SetBodyPose ).toHaveBeenLastCalledWith(
					character, 0, 0, 5, upright, 0, 0, upright,
				);
			},
		);

		it(
			"a command that throws is logged and the rest of the batch still "
				+ "runs",
			() => {
				const log = SilenceConsole();
				const { bridge, apply } = Setup();
				bridge.AddBoxShape!.mockImplementationOnce( () => {
					throw new Error( "native crash" );
				} );

				apply(
					{
						operation: EPhysOpType.SpawnBody,
						entityId: 1,
						bodyType: EPhysBodyType.Static,
						shape: Box,
						transform: Identity,
						layer: 1,
						mask: -1,
						objectKind: EPhysObjectKind.Solid,
					},
					{ operation: EPhysOpType.Sync, token: 5 },
				);
				expect( log.error ).toHaveBeenCalled();
				expect( String( log.error.mock.calls[0]![0] ) )
					.toContain( "native crash" );
			},
		);

		describe( "bodies", () => {
			it(
				"static and dynamic bodies are removed through the right "
					+ "bridge "
				+ "call; unknown ids are ignored",
				() => {
					const { bridge, apply, spawn } = Setup();
					spawn( 1, EPhysBodyType.Static );
					spawn( 2, EPhysBodyType.Dynamic, Box, { mass: 2 } );

					apply(
						{ operation: EPhysOpType.RemoveBody, entityId: 1 },
						{ operation: EPhysOpType.RemoveBody, entityId: 2 },
						{ operation: EPhysOpType.RemoveBody, entityId: 99 },
					);
					expect( bridge.RemoveStatic ).toHaveBeenCalledTimes( 1 );
					expect( bridge.RemoveBody ).toHaveBeenCalledTimes( 1 );
				},
			);

			it( "spawning an entity id twice replaces the old body", () => {
				const { bridge, spawn } = Setup();
				spawn( 1, EPhysBodyType.Dynamic );
				spawn( 1, EPhysBodyType.Dynamic );
				expect( bridge.RemoveBody ).toHaveBeenCalledTimes( 1 );
				expect( bridge.AddDynamicBody ).toHaveBeenCalledTimes( 2 );
			} );

			it(
				"a dynamic body without a mass defaults to 1; continuous "
					+ "detection "
				+ "is passed through",
				() => {
					const { bridge, spawn } = Setup();
					spawn( 1, EPhysBodyType.Dynamic );
					spawn(
						2,
						EPhysBodyType.Dynamic,
						Box,
						{ mass: 5, continuousDetection: true },
					);
					expect( bridge.AddDynamicBody!.mock.calls[0]![8] )
						.toBe( 1 );
					expect( bridge.AddDynamicBody!.mock.calls[0]![13] )
						.toBe( false );
					expect( bridge.AddDynamicBody!.mock.calls[1]![8] )
						.toBe( 5 );
					expect( bridge.AddDynamicBody!.mock.calls[1]![13] )
						.toBe( true );
				},
			);

			it(
				"SetPose teleports dynamic/kinematic bodies (and a character's "
					+ "own "
				+ "position); statics and unknown ids are ignored",
				() => {
					const { bridge, apply, spawn } = Setup();
					spawn( 1, EPhysBodyType.Static );
					spawn(
						2,
						EPhysBodyType.Kinematic,
						Capsule,
						{ objectKind: EPhysObjectKind.Character },
					);
					apply(
						{
							operation: EPhysOpType.SetPose,
							entityId: 1,
							transform: Identity,
						},
						{
							operation: EPhysOpType.SetPose,
							entityId: 99,
							transform: Identity,
						},
						{
							operation: EPhysOpType.SetPose,
							entityId: 2,
							transform: [4, 5, 6, 0, 0, 0, 1],
						},
					);
					expect( bridge.SetBodyPose ).toHaveBeenCalledTimes( 1 );
					expect( bridge.SetBodyPose!.mock.calls[0]!.slice( 1, 4 ) )
						.toEqual( [4, 5, 6] );

					apply(
						{
							operation: EPhysOpType.MoveCharacter,
							entityId: 2,
							velocity: [0, 0, 0],
							layer: 1,
							mask: -1,
						},
					);
				},
			);

			it(
				"every pose write (teleport, character move) "
					+ "wakes "
				+ "the body first: CSPhysics only updates the broad-phase "
				+ "bounds of "
				+ "awake bodies, so a sleeping character would walk through "
				+ "coins without overlapping them",
				() => {
					const { bridge, apply, spawn, world } = Setup();
					const calls: string[] = [];
					bridge.SetAwakeState!.mockImplementation(
						( handle: number, awake: boolean ) => {
							calls.push( `awake ${ handle } ${ awake }` );
						},
					);
					bridge.SetBodyPose!.mockImplementation(
						( handle: number ) => {
							calls.push( `pose ${ handle }` );
						},
					);
					spawn( 1, EPhysBodyType.Kinematic );
					spawn(
						2,
						EPhysBodyType.Kinematic,
						Capsule,
						{ objectKind: EPhysObjectKind.Character },
					);
					apply(
						{
							operation: EPhysOpType.SetPose,
							entityId: 1,
							transform: [1, 0, 0, 0, 0, 0, 1],
						},
					);
					apply(
						{
							operation: EPhysOpType.SetKinematicTarget,
							entityId: 1,
							transform: [2, 0, 0, 0, 0, 0, 1],
						},
					);
					apply(
						{
							operation: EPhysOpType.MoveCharacter,
							entityId: 2,
							velocity: [1, 0, 0],
							layer: 1,
							mask: -1,
						},
					);
					world.Step( 1 / 60 );

					const poses = calls.flatMap(
						( call, i ) => ( call.startsWith( "pose" )
							? [[calls[i - 1], call]]
							: [] ),
					);
					// (a kinematic target is no pose write: the physics moves
					// the body and wakes it)
					expect( poses.length ).toBeGreaterThanOrEqual( 2 );
					for ( const [before, pose] of poses ) {
						expect( before )
							.toBe( `awake ${ pose!.split( " " )[1] } true` );
					}
				},
			);

			it(
				"velocity, angular velocity, impulse and awake commands wake "
					+ "the "
				+ "body first and ignore unknown / static ids",
				() => {
					const { bridge, apply, spawn } = Setup();
					spawn( 1, EPhysBodyType.Dynamic );
					spawn( 2, EPhysBodyType.Static );

					apply(
						{
							operation: EPhysOpType.SetLinearVelocity,
							entityId: 1,
							velocity: [1, 2, 3],
						},
						{
							operation: EPhysOpType.SetAngularVelocity,
							entityId: 1,
							velocity: [4, 5, 6],
						},
						{
							operation: EPhysOpType.ApplyImpulse,
							entityId: 1,
							impulse: [7, 8, 9],
							offset: [1, 1, 1],
						},
						{
							operation: EPhysOpType.SetAwake,
							entityId: 1,
							awake: false,
						},
					);
					expect( bridge.SetLinearVelocity )
						.toHaveBeenCalledWith( expect.any( Number ), 1, 2, 3 );
					expect( bridge.SetAngularVelocity )
						.toHaveBeenCalledWith( expect.any( Number ), 4, 5, 6 );
					expect( bridge.ApplyImpulse )
						.toHaveBeenCalledWith(
							expect.any( Number ),
							7,
							8,
							9,
							1,
							1,
							1,
						);
					// woken three times, then told to sleep
					expect( bridge.SetAwakeState ).toHaveBeenCalledTimes( 4 );
					expect( bridge.SetAwakeState!.mock.calls.at( -1 )![1] )
						.toBe( false );

					bridge.SetAwakeState!.mockClear();
					apply(
						{
							operation: EPhysOpType.SetLinearVelocity,
							entityId: 2,
							velocity: [1, 1, 1],
						},
						{
							operation: EPhysOpType.SetLinearVelocity,
							entityId: 99,
							velocity: [1, 1, 1],
						},
						{
							operation: EPhysOpType.SetAngularVelocity,
							entityId: 99,
							velocity: [1, 1, 1],
						},
						{
							operation: EPhysOpType.ApplyImpulse,
							entityId: 99,
							impulse: [1, 1, 1],
							offset: [0, 0, 0],
						},
						{
							operation: EPhysOpType.SetAwake,
							entityId: 99,
							awake: true,
						},
					);
					expect( bridge.SetAwakeState ).not.toHaveBeenCalled();
				},
			);

			it(
				"a move command for something that is not a character is "
					+ "ignored",
				() => {
					const { bridge, apply, spawn, world } = Setup();
					spawn( 1, EPhysBodyType.Dynamic );
					apply(
						{
							operation: EPhysOpType.MoveCharacter,
							entityId: 1,
							velocity: [1, 0, 0],
							layer: 1,
							mask: -1,
						},
					);
					world.Step( 1 / 60 );
					expect( bridge.MoveCharacter ).not.toHaveBeenCalled();
				},
			);
		} );

		describe( "shapes", () => {
			it( "builds every kind, caching only the primitive ones", () => {
				const { bridge, spawn } = Setup();
				const sphere: FPhysicsShapeDescriptor = {
					shape: EPhysShape.Sphere,
					radius: 1,
				};
				const cylinder: FPhysicsShapeDescriptor = {
					shape: EPhysShape.Cylinder,
					radius: 1,
					height: 2,
				};
				const hull: FPhysicsShapeDescriptor = {
					shape: EPhysShape.ConvexHull,
					points: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1],
				};
				const mesh: FPhysicsShapeDescriptor = {
					shape: EPhysShape.TriangleMesh,
					vertices: [0, 0, 0, 1, 0, 0, 0, 0, 1],
					scale: [2, 2, 2],
				};

				for ( const [i, shape] of [
					sphere,
					sphere,
					cylinder,
					cylinder,
					Capsule,
					Capsule,
					hull,
					hull,
				].entries() ) {
					spawn( i + 1, EPhysBodyType.Static, shape );
				}
				spawn( 20, EPhysBodyType.Static, mesh );
				spawn( 21, EPhysBodyType.Static, mesh );

				expect( bridge.AddSphereShape ).toHaveBeenCalledTimes( 1 );
				expect( bridge.AddCylinderShape ).toHaveBeenCalledTimes( 1 );
				expect( bridge.AddCapsuleShape ).toHaveBeenCalledTimes( 1 );
				expect( bridge.AddConvexHullShape ).toHaveBeenCalledTimes( 2 );
				expect( bridge.AddTriangleMeshShape )
					.toHaveBeenCalledTimes( 2 );
				expect( bridge.AddTriangleMeshShape!.mock.calls[0] )
					.toEqual(
						[
							mesh.shape === EPhysShape.TriangleMesh
								? mesh.vertices
								: [],
							2,
							2,
							2,
						],
					);
			} );
		} );

		describe( "queries", () => {
			it(
				"sphere sweep: with and without an entity to exclude (an "
					+ "unknown "
				+ "one excludes nothing)",
				() => {
					const { bridge, apply, spawn, replies } = Setup();
					spawn( 1, EPhysBodyType.Dynamic );
					const query = (
						excludeEntityId?: number,
					): FPhysicsCommand => ( {
						operation: EPhysOpType.Query, queryId: 1,
						query: {
							type: EPhysQueryType.SweepSphere,
							origin: [0, 1, 0],
							direction: [0, 0, -1],
							maxDistance: 10,
							radius: 0.1,
							layer: -1,
							mask: -1,
							...( excludeEntityId !== undefined
								? { excludeEntityId }
								: {} ),
						},
					} );

					apply( query(), query( 1 ), query( 99 ) );
					expect(
						bridge.SweepSphereCast!.mock.calls.map(
							( c ) => c[10],
						),
					)
						.toEqual( [0, expect.any( Number ), 0] );
					// one message answers the batch: [hit, position, point,
					// normal, distance, hitEntityId] each
					expect( replies ).toHaveLength( 1 );
					expect( Answers( replies )[0] ).toEqual(
						[1, [1, 1, 2, 3, 4, 5, 6, 0, 1, 0, 9, 8]],
					);
				},
			);

			it(
				"projectile sweep: an unknown projectile reports a miss at its "
					+ "own "
				+ "position",
				() => {
					const { world, bridge, apply, spawn, replies } = Setup();
					spawn(
						1,
						EPhysBodyType.Kinematic,
						Box,
						{ objectKind: EPhysObjectKind.Projectile },
					);
					const sweep = ( entityId: number ): FPhysicsCommand => ( {
						operation: EPhysOpType.Query, queryId: entityId,
						query: {
							type: EPhysQueryType.SweepProjectile,
							entityId,
							position: [1, 2, 3],
							velocity: [0, 0, -50],
							dt: 0.1,
							radius: 0.1,
							layer: 4,
							mask: 1,
						},
					} );

					apply( sweep( 1 ), sweep( 99 ) );
					expect( bridge.SweepProjectile ).toHaveBeenCalledTimes( 1 );
					const [found, missed] = Answers( replies );

					expect( found![0] ).toBe( 1 );
					expect( found![1].slice( 0, 7 ) )
						.toEqual( [1, 1, 2, 3, 4, 5, 6] );
					expect( found![1][11] ).toBe( 7 );
					// a miss where it is, the normal up
					expect( missed ).toEqual(
						[99, [0, 1, 2, 3, 0, 0, 0, 0, 1, 0, 0, 0]],
					);

					world.CreateWorld( { gravity: [0, 0, -10], zUp: true } );
					replies.length = 0;
					apply( sweep( 99 ) );
					expect( bridge.SweepProjectile ).toHaveBeenCalledTimes( 1 );
					expect( Answers( replies ) ).toEqual(
						[[99, [0, 1, 2, 3, 0, 0, 0, 0, 0, 1, 0, 0]]],
					);
				},
			);

			it( "awake state of a body, or false for an unknown one", () => {
				const { bridge, apply, spawn, replies } = Setup();
				spawn( 1, EPhysBodyType.Dynamic );
				bridge.GetAwakeState!.mockReturnValueOnce( false );
				apply(
					{
						operation: EPhysOpType.Query,
						queryId: 1,
						query: { type: EPhysQueryType.AwakeState, entityId: 1 },
					},
					{
						operation: EPhysOpType.Query,
						queryId: 2,
						query: { type: EPhysQueryType.AwakeState, entityId: 99 },
					},
				);
				expect( Answers( replies ).map( ( [, a] ) => a[0] ) )
					.toEqual( [0, 0] );
			} );
		} );

		it(
			"ResetWorld recreates the bridge world and forgets every body",
			() => {
				const { bridge, apply, spawn, world } = Setup();
				spawn( 1, EPhysBodyType.Dynamic );
				apply(
					{
						operation: EPhysOpType.ResetWorld,
						settings: {
							gravity: [0, -5, 0],
							velocityIterations: 4,
							substeps: 2,
							frictionCoefficient: 0.5,
							maximumRecoveryVelocity: 3,
						},
					},
				);

				expect( bridge.CreateWorld )
					.toHaveBeenLastCalledWith( 0, -5, 0, 4, 2, false, 0.5, 3 );
				apply(
					{
						operation: EPhysOpType.SetLinearVelocity,
						entityId: 1,
						velocity: [1, 1, 1],
					},
				);
				expect( bridge.SetLinearVelocity ).not.toHaveBeenCalled();
				// the old body id, no longer known
				bridge.Step!.mockReturnValueOnce(
					BridgeView(
						Float64Array.from(
							[2, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0],
						),
					),
				);
				expect( world.Step( 1 / 60 ).bodyCount ).toBe( 0 );
			},
		);

		describe( "stepping", () => {
			it(
				"reports overlap events as an Int32Array, or null when nothing "
				+ "changed",
				() => {
					const { bridge, world } = Setup();
					expect( world.Step( 1 / 60 ).overlaps ).toBeNull();

					bridge.GetLastOverlapEvents!.mockReturnValueOnce(
						BridgeView( Int32Array.from( [3, 4, 1, 3, 5, 0] ) ),
					);
					const overlaps = world.Step( 1 / 60 ).overlaps!;
					expect( overlaps ).toBeInstanceOf( Int32Array );
					expect( Array.from( overlaps ) )
						.toEqual( [3, 4, 1, 3, 5, 0] );
				},
			);

			it(
				"sends a kinematic target to the physics as the body's pose "
					+ "(at its centroid), in one call; the physics moves the "
					+ "body there with the velocity that takes it there",
				() => {
					const { bridge, apply, spawn, world } = Setup();
					spawn( 1, EPhysBodyType.Kinematic );
					const half = Math.SQRT1_2;
					apply(
						{
							operation: EPhysOpType.SetKinematicTarget,
							entityId: 1,
							transform: [0, 0, 2, 0, half, 0, half],
						},
					);
					expect( bridge.SetKinematicTarget ).toHaveBeenCalledWith(
						expect.any( Number ), 0, 0, 2, 0, half, 0, half,
					);
					world.Step( 0.5 );
					// nothing derived or teleported here any more
					expect( bridge.SetLinearVelocity ).not.toHaveBeenCalled();
					expect( bridge.SetAngularVelocity ).not.toHaveBeenCalled();
					expect( bridge.SetBodyPose ).not.toHaveBeenCalled();

					// a body that isn't there: nothing is sent
					apply(
						{
							operation: EPhysOpType.SetKinematicTarget,
							entityId: 99,
							transform: [0, 0, 0, 0, 0, 0, 1],
						},
					);
					expect( bridge.SetKinematicTarget )
						.toHaveBeenCalledTimes( 1 );
				},
			);

			it(
				"snapshot rows for bodies that vanished are dropped; the row "
				+ "layout is 14 doubles",
				() => {
					const { bridge, spawn, world } = Setup();
					spawn( 1, EPhysBodyType.Dynamic );
					// two body ids nobody registered
					bridge.Step!.mockReturnValueOnce(
						BridgeView( Float64Array.from( [
							98,
							...new Array<number>( 13 ).fill( 0 ),
							99,
							...new Array<number>( 13 ).fill( 0 ),
						] ) ),
					);
					const step = world.Step( 1 / 60 );
					expect( step.bodyCount ).toBe( 0 );
					expect( new Float64Array( step.bodies ).length )
						.toBeGreaterThanOrEqual( 2 * BODY_STRIDE );
				},
			);

			it(
				"a step's buffers come from the ones the game logic gave back "
					+ "(a few, the larger ones kept)",
				() => {
					const { bridge, spawn, world } = Setup();
					// a buffer too small for a body's row: not taken
					const small = new ArrayBuffer( 8 );

					spawn( 1, EPhysBodyType.Dynamic );
					world.ReturnBuffers( [ small ] );
					bridge.Step!.mockReturnValueOnce( BridgeView(
						Float64Array.from(
							[ 2, ...new Array<number>( 13 ).fill( 0 ) ],
						),
					) );
					expect( world.Step( 1 / 60 ).bodies ).not.toBe( small );
					const first = world.Step( 1 / 60 );

					world.ReturnBuffers( [ first.bodies, first.characters ] );
					const second = world.Step( 1 / 60 );

					expect( [ first.bodies, first.characters ] )
						.toContain( second.bodies );
					// more than the pool keeps: the larger ones stay
					world.ReturnBuffers( Array.from(
						{ length: 8 },
						( _, i ) => new ArrayBuffer( 1024 * ( i + 1 ) ),
					) );
					const third = world.Step( 1 / 60 );

					expect( third.bodies.byteLength ).toBe( 1024 * 3 );
				},
			);
		} );

		describe( "character moves", () => {
			function Character() {
				const t = Setup();
				t.spawn(
					10,
					EPhysBodyType.Kinematic,
					Capsule,
					{
						objectKind: EPhysObjectKind.Character,
						transform: [0, 1, 0, 0, 0, 0, 1],
					},
				);
				return t;
			}
			const move = (
				v: [number, number, number] = [0, 0, -5],
			): FPhysicsCommand => ( {
				operation: EPhysOpType.MoveCharacter,
				entityId: 10,
				velocity: v,
				layer: 2,
				mask: -1,
				options: { skinWidth: 0.05 },
			} );

			it(
				"passes the merged options (defaults + overrides) and consumes "
				+ "each command exactly once",
				() => {
					const { bridge, apply, world } = Character();
					apply( move() );
					world.Step( 1 / 60 );
					world.Step( 1 / 60 );
					expect( bridge.MoveCharacter ).toHaveBeenCalledTimes( 1 );
					expect( bridge.MoveCharacter!.mock.calls[0]!.slice( 12 ) )
						.toEqual( [4, 0.05, 46, 0.08] );
				},
			);

			it(
				"reports a character that is airborne, and a zero-length step "
				+ "leaves its body without velocity",
				() => {
					const { bridge, apply, world } = Character();
					bridge.MoveCharacter!.mockReturnValueOnce(
						[0, 5, 0, 0, 0, 1, 0, 0, 1, 2, 3],
					);
					apply( move() );
					const step = world.Step( 0 );
					expect( new Float64Array( step.characters )[1] ).toBe( 0 );
					expect(
						bridge.SetLinearVelocity!.mock.calls.at( -1 )!
							.slice( 1 ),
					)
						.toEqual( [0, 0, 0] );
				},
			);

			it(
				"is carried by a moving ground body, but not by a static one, "
					+ "an "
				+ "unknown one, or when airborne",
				() => {
					const { bridge, apply, spawn, world } = Character();
					// a moving platform
					spawn( 20, EPhysBodyType.Kinematic );
					spawn( 21, EPhysBodyType.Static );          // level geometry
					const stand = ( ground: number, onFloor = 1 ): void => {
						bridge.MoveCharacter!.mockReturnValueOnce(
							[0, 1, 0, onFloor, 0, 1, 0, ground, 0, 0, 0],
						);
						apply( move( [0, 0, 0] ) );
						world.Step( 0.1 );
					};
					const carried = (): number => (
						bridge.MoveCharacter!.mock.calls.at(
							-1,
						)![1] as number
					);
					bridge.GetLinearVelocity!.mockImplementation(
						() => [5, 0, 0],
					);

					stand( 20 );        // standing on the platform
					apply( move( [0, 0, 0] ) ); world.Step( 0.1 );
					// x moved by 5 m/s * 0.1 s before the sweep
					expect( carried() ).toBeCloseTo( 0.5 );

					stand( 21 );        // now on static geometry
					apply( move( [0, 0, 0] ) ); world.Step( 0.1 );
					expect( carried() ).toBeCloseTo( 0 );

					stand( 999 );       // on something that no longer exists
					apply( move( [0, 0, 0] ) ); world.Step( 0.1 );
					expect( carried() ).toBeCloseTo( 0 );

					stand( 20, 0 );     // "on" the platform but airborne
					apply( move( [0, 0, 0] ) ); world.Step( 0.1 );
					expect( carried() ).toBeCloseTo( 0 );
				},
			);
		} );

		it(
			"answers a batch's queries in one message - those before a Sync "
				+ "before it - and reuses the answer buffers given back",
			() => {
				const { apply, replies, world, spawn } = Setup();
				const awake = ( queryId: number ): FPhysicsCommand => ( {
					operation: EPhysOpType.Query,
					queryId,
					query: { type: EPhysQueryType.AwakeState, entityId: 99 },
				} );
				const ids = Array.from( { length: 20 }, ( _, i ) => i + 1 );

				apply(
					...ids.map( awake ),
					{ operation: EPhysOpType.Sync, token: 5 },
					awake( 30 ),
				);
				expect( replies.map( ( r ) => r.state ) ).toEqual(
					[
						EPhysState.QueryResult,
						EPhysState.SyncAck,
						EPhysState.QueryResult,
					],
				);
				expect( Answers( replies ).map( ( [id] ) => id ) )
					.toEqual( [...ids, 30] );

				const used = ( replies[2] as {
					results: Float64Array<ArrayBuffer>;
				} )
					.results.buffer;

				world.ReturnAnswerBuffers( [used] );
				apply( awake( 40 ) );
				expect(
					( replies[3] as { results: Float64Array; } ).results.buffer,
				)
					.toBe( used );

				// a body that is there and awake
				spawn( 1, EPhysBodyType.Dynamic );
				apply( {
					operation: EPhysOpType.Query,
					queryId: 50,
					query: { type: EPhysQueryType.AwakeState, entityId: 1 },
				} );
				expect( Answers( replies ).at( -1 ) )
					.toEqual( [50, [1, ...new Array<number>( 11 ).fill( 0 )]] );
			},
		);

		it( "answers Sync markers", () => {
			const { apply, replies } = Setup();
			apply( { operation: EPhysOpType.Sync, token: 3 } );
			expect( replies )
				.toEqual( [{ state: EPhysState.SyncAck, token: 3 }] );
		} );

		describe( "SDF chunks", () => {
			const Chunk = (
				key: string,
				triangles = 1,
			): ChunkCommand => ( {
				operation: EPhysOpType.SdfChunk,
				key,
				positions: new Float32Array( [ 0, 0, 0, 1, 0, 0, 0, 0, 1 ] ),
				indices: new Uint16Array( triangles * 3 ),
				layer: 1,
				mask: -1,
				ownerId: 0,
			} );

			it( "adds a chunk as a static at the origin", () => {
				const { bridge, apply } = Setup();

				apply( Chunk( "0,0,0" ) );

				const view = bridge.ChunkBuffer!.mock.results[0]!.value as {
					memory: Uint8Array;
					dispose: ReturnType<typeof vi.fn>;
				};

				// the chunk's bytes, copied into the bridge's memory
				expect( bridge.ChunkBuffer ).toHaveBeenCalledWith( 42 );
				expect( new Float32Array( view.memory.buffer, 0, 9 )[3] )
					.toBe( 1 );
				expect( view.dispose ).toHaveBeenCalled();
				expect( bridge.AddIndexedMeshShape )
					.toHaveBeenCalledWith( 36, 6 );
				expect( bridge.AddStaticBody ).toHaveBeenCalledWith(
					expect.any( Number ),
					0, 0, 0, 0, 0, 0, 1,
					1, -1, 0, EPhysObjectKind.Solid,
				);
			} );

			it(
				"keeps identical collision geometry without waking bodies",
				() => {
					const { bridge, apply } = Setup();

					for ( let i = 0; i < 1000; i++ ) {
						apply( Chunk( "a" ) );
					}
					expect( bridge.ChunkBuffer ).toHaveBeenCalledTimes( 1 );
					expect( bridge.AddIndexedMeshShape )
						.toHaveBeenCalledTimes( 1 );
					expect( bridge.SurfaceChanged ).toHaveBeenCalledTimes( 1 );
					expect( bridge.SetStaticShape ).not.toHaveBeenCalled();
				},
			);

			it(
				"owns snapshots of offset views and detects reused buffer "
					+ "changes",
				() => {
					const { bridge, apply } = Setup();
					const positions = new Float32Array( 12 ).subarray( 3 );
					const indices = new Uint16Array( 6 ).subarray( 3 );
					const command = { ...Chunk( "a" ), positions, indices };

					apply( command );
					positions[0] = 1;
					apply( command );
					indices[0] = 1;
					apply( command );
					// Exact float bits distinguish signed zero as well.
					positions[1] = -0;
					apply( command );
					apply(
						{
							...command,
							positions: positions.slice(),
							indices: indices.slice(),
						},
					);
					expect( bridge.AddIndexedMeshShape )
						.toHaveBeenCalledTimes( 4 );
					expect( bridge.SetStaticShape ).toHaveBeenCalledTimes( 3 );
					apply( { ...command, positions: new Float32Array( 12 ) } );
					expect( bridge.AddIndexedMeshShape )
						.toHaveBeenCalledTimes( 5 );
				},
			);

			it(
				"changes owner and filters without rebuilding identical "
					+ "triangles",
				() => {
					const { bridge, apply } = Setup();

					apply( Chunk( "a" ) );
					apply( { ...Chunk( "a" ), mask: 0xffffffff } );
					expect( bridge.AddStaticBody ).toHaveBeenCalledTimes( 1 );
					apply( { ...Chunk( "a" ), ownerId: 19 } );
					apply( { ...Chunk( "a" ), ownerId: 19, layer: 2 } );
					apply(
						{ ...Chunk( "a" ), ownerId: 19, layer: 2, mask: 4 },
					);
					expect( bridge.AddIndexedMeshShape )
						.toHaveBeenCalledTimes( 1 );
					expect( bridge.AddStaticBody ).toHaveBeenCalledTimes( 4 );
					expect( bridge.RemoveStatic ).toHaveBeenCalledTimes( 3 );
					expect( bridge.RemoveShape ).not.toHaveBeenCalled();
					expect( bridge.SurfaceChanged ).toHaveBeenCalledTimes( 4 );
					apply( { ...Chunk( "a", 2 ), ownerId: 21 } );
					expect( bridge.RemoveShape ).toHaveBeenCalledTimes( 1 );
					expect( bridge.AddStaticBody ).toHaveBeenLastCalledWith(
						expect.any( Number ), 0, 0, 0, 0, 0, 0, 1,
						1, -1, 21, EPhysObjectKind.Solid,
					);
				},
			);

			it(
				"removes empty geometry without entering the native bridge",
				() => {
					const { bridge, apply } = Setup();

					apply( Chunk( "a" ) );
					apply( Chunk( "a", 0 ) );
					apply(
						{ ...Chunk( "b" ), positions: new Float32Array( 0 ) },
					);
					expect( bridge.ChunkBuffer ).toHaveBeenCalledTimes( 1 );
					expect( bridge.RemoveStatic ).toHaveBeenCalledTimes( 1 );
					apply( Chunk( "a" ) );
					expect( bridge.AddIndexedMeshShape )
						.toHaveBeenCalledTimes( 2 );
				},
			);

			it(
				"does not cache failed native builds and retries their "
					+ "geometry",
				() => {
					const { bridge, apply } = Setup();

					apply( Chunk( "a" ) );
					bridge.AddIndexedMeshShape!.mockReturnValueOnce( 0 );
					apply( Chunk( "a", 2 ) );
					apply( Chunk( "a", 2 ) );
					expect( bridge.AddIndexedMeshShape )
						.toHaveBeenCalledTimes( 3 );
					expect( bridge.RemoveShape ).toHaveBeenCalledTimes( 1 );
					expect( bridge.AddStaticBody ).toHaveBeenCalledTimes( 2 );
				},
			);

			it( "swaps a rebuilt chunk in place and frees the old mesh", () => {
				const { bridge, apply } = Setup();

				apply( Chunk( "a" ) );

				const staticId = bridge.AddStaticBody!.mock.results[0]!.value;
				const first =
					bridge.AddIndexedMeshShape!.mock.results[0]!.value;

				apply( Chunk( "a", 2 ) );

				const second =
					bridge.AddIndexedMeshShape!.mock.results[1]!.value;

				expect( bridge.AddStaticBody ).toHaveBeenCalledTimes( 1 );
				expect( bridge.SetStaticShape )
					.toHaveBeenCalledWith( staticId, second );
				expect( bridge.RemoveShape ).toHaveBeenCalledWith( first );
			} );

			it(
				"removes a chunk, also when a rebuild leaves no triangles",
				() => {
					const { bridge, apply } = Setup();

					apply( Chunk( "a" ), Chunk( "b" ) );
					apply( { operation: EPhysOpType.RemoveSdfChunk, key: "a" } );
					expect( bridge.RemoveStatic ).toHaveBeenCalledTimes( 1 );
					// unknown keys: nothing
					apply( { operation: EPhysOpType.RemoveSdfChunk, key: "a" } );
					expect( bridge.RemoveStatic ).toHaveBeenCalledTimes( 1 );

					bridge.AddIndexedMeshShape!.mockReturnValueOnce( 0 );
					apply( Chunk( "b", 0 ) );
					expect( bridge.RemoveStatic ).toHaveBeenCalledTimes( 2 );
					expect( bridge.RemoveShape ).toHaveBeenCalledTimes( 2 );
				},
			);

			// a floor at y = 1 over x, z in 0..4, wound counter-clockwise
			// seen from above (facing up); `flip`: facing down (a ceiling)
			type ChunkCommand = Extract<
				FPhysicsCommand,
				{ operation: EPhysOpType.SdfChunk; }
			>;
			const Floor = ( flip = false ): ChunkCommand => ( {
				operation: EPhysOpType.SdfChunk,
				key: "floor",
				positions: new Float32Array(
					[ 0, 1, 0, 0, 1, 4, 4, 1, 0, 4, 1, 4 ],
				),
				indices: new Uint16Array( flip
					? [ 0, 2, 1, 2, 3, 1, 0, 0, 0 ]
					: [ 0, 1, 2, 2, 1, 3, 0, 0, 0 ] ),
				layer: 1,
				mask: -1,
				ownerId: 0,
			} );

			it(
				"tells the physics a surface changed: it pushes the bodies it "
					+ "closed over up out of it",
				() => {
					const { bridge, apply } = Setup();
					apply( Floor() );
					const staticId = bridge.AddStaticBody!.mock.results.at(
						-1,
					)!.value;
					expect( bridge.SurfaceChanged )
						.toHaveBeenCalledWith( staticId );
					// changed triangle winding: rebuilt in place and told again
					apply( Floor( true ) );
					expect( bridge.SurfaceChanged ).toHaveBeenCalledTimes( 2 );
					expect( bridge.SetLinearVelocity ).not.toHaveBeenCalled();
				},
			);

			it(
				"looks at every chunk over a body: under an overhang it stays",
				() => {
					const { bridge, world, apply, spawn } = Setup();

					spawn(
						5,
						EPhysBodyType.Dynamic,
						{ shape: EPhysShape.Sphere, radius: 0.3 },
					);
					// the underside of a blob (another chunk), then its top; a
					// chunk elsewhere has no say
					bridge.GetBodyPose!.mockReturnValue(
						[ 1, 0.5, 1, 0, 0, 0, 1 ],
					);
					apply(
						{
							...Floor(),
							key: "far",
							positions: new Float32Array(
								[ 10, 1, 0, 10, 1, 4, 14, 1, 0, 14, 1, 4 ],
							),
						},
					);
					apply( { ...Floor( true ), key: "under" } );
					apply(
						{
							...Floor(),
							key: "top",
							positions: new Float32Array(
								[ 0, 2, 0, 0, 2, 4, 4, 2, 0, 4, 2, 4 ],
							),
						},
					);
					world.Step( 1 / 60 );
					expect( bridge.SetLinearVelocity ).not.toHaveBeenCalled();
				},
			);

			it(
				"gives up on a body it can't get out, and forgets removed ones",
				() => {
					const { bridge, world, apply, spawn } = Setup();

					spawn(
						5,
						EPhysBodyType.Dynamic,
						{ shape: EPhysShape.Sphere, radius: 0.3 },
					);
					spawn(
						6,
						EPhysBodyType.Dynamic,
						{ shape: EPhysShape.Sphere, radius: 0.3 },
					);
					bridge.GetBodyPose!.mockReturnValue(
						[ 1, 0.5, 1, 0, 0, 0, 1 ],
					);
					apply( Floor() );
					apply(
						{
							operation: EPhysOpType.RemoveBody,
							entityId: 6,
						} as FPhysicsCommand,
					);
					for ( let i = 0; i < 125; i++ ) {
						world.Step( 1 / 60 );
					}
					bridge.SetLinearVelocity!.mockClear();
					world.Step( 1 / 60 );
					expect( bridge.SetLinearVelocity ).not.toHaveBeenCalled();
				},
			);

			it.each( [false, true] )( "installs and replaces streamed Blender colliders (Z-up=%s)", ( zUp ) => {
				const { bridge, world } = Setup();
				world.CreateWorld( { gravity: [0, 0, 0], zUp } );
				world.HandleSdf( { Type: "begin", Epoch: 2, Layer: 8, Mask: 3 } );
				const chunk = {
					Key: "a", Basis: "blender" as const,
					Positions: Float32Array.of( 1, 2, 3, 4, 2, 3, 1, 5, 3 ),
					Indices: Uint16Array.of( 0, 1, 2 ),
				};
				world.HandleSdf( { Type: "chunks", Epoch: 2, Built: [chunk], Removed: [] } );
				const expected = zUp ? [0, 0, 0, 1] : [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
				expect( bridge.AddStaticBody.mock.calls.at( -1 )?.slice( 4, 8 ) ).toEqual( expected );
				world.HandleSdf( { Type: "chunks", Epoch: 2, Built: [
					{ ...chunk, Positions: Float32Array.of( 1, 2, 4, 4, 2, 4, 1, 5, 4 ) },
				], Removed: [] } );
				expect( world.SdfQueued ).toBe( 1 );
				world.ApplySdf( Infinity );
				expect( bridge.AddStaticBody ).toHaveBeenCalledTimes( 1 );
				expect( bridge.SetStaticShape ).toHaveBeenCalledTimes( 1 );
			} );

			it( "takes the SDF worker's chunks for the current scene", () => {
				const { bridge, world } = Setup();
				const chunk = ( key: string ) => ( {
					Key: key,
					Positions: new Float32Array( 9 ),
					Indices: new Uint16Array( 3 ),
				} );

				world.HandleSdf(
					{ Type: "begin", Epoch: 2, Layer: 8, Mask: 3 },
				);
				// an older scene's: dropped
				world.HandleSdf( {
					Type: "chunks", Epoch: 1, Built: [ chunk( "old" ) ],
					Removed: [],
				} );
				expect( bridge.AddStaticBody ).not.toHaveBeenCalled();
				world.HandleSdf( {
					Type: "chunks",
					Epoch: 2,
					Built: [ chunk( "a" ), chunk( "b" ) ],
					Removed: [],
				} );
				expect( bridge.AddStaticBody ).toHaveBeenCalledWith(
					expect.any( Number ),
					0, 0, 0, 0, 0, 0, 1,
					8, 3, 0, EPhysObjectKind.Solid,
				);
				world.HandleSdf( {
					Type: "chunks", Epoch: 2, Built: [], Removed: [ "a" ],
				} );
				expect( bridge.RemoveStatic ).toHaveBeenCalledTimes( 1 );
				// a new scene drops the rest
				world.HandleSdf(
					{ Type: "begin", Epoch: 3, Layer: 1, Mask: -1 },
				);
				expect( bridge.RemoveStatic ).toHaveBeenCalledTimes( 2 );
			} );

			it(
				"swaps rebuilt chunks in later, the newest of each, and says "
					+ "which messages are all in",
				() => {
					const { bridge, world } = Setup();
					let revision = 0;
					const chunk = ( key: string ) => ( {
						Key: key,
						Positions: new Float32Array(
							[ ++revision, 0, 0, 1, 0, 0, 0, 0, 1 ],
						),
						Indices: new Uint16Array( 3 ),
					} );
					const send = (
						built: string[],
						removed: string[] = [],
					) => world.HandleSdf( {
						Type: "chunks",
						Epoch: 2,
						Built: built.map( chunk ),
						Removed: removed,
					} );
					const now = vi.spyOn( performance, "now" );

					world.HandleSdf(
						{ Type: "begin", Epoch: 2, Layer: 1, Mask: -1 },
					);
					// new chunks go in at once
					send( [ "a", "b", "c" ] );
					expect( world.SdfQueued ).toBe( 0 );
					expect( world.TakeSdfTaken() ).toEqual( [ 2 ] );
					// rebuilt ones wait; a newer build of one replaces it, a
					// removal drops it
					send( [ "a", "b" ] );
					send( [ "a" ], [ "b" ] );
					send( [ "c" ] );
					expect( world.SdfQueued ).toBe( 2 );
					expect( bridge.SetStaticShape ).not.toHaveBeenCalled();
					// the first message has nothing waiting any more
					expect( world.TakeSdfTaken() ).toEqual( [ 2 ] );
					// past the deadline: one all the same, oldest first
					now.mockReturnValue( 100 );
					world.ApplySdf( 50 );
					expect( bridge.SetStaticShape ).toHaveBeenCalledTimes( 1 );
					expect( world.TakeSdfTaken() ).toEqual( [ 2 ] );
					world.ApplySdf( 200 );
					expect( bridge.SetStaticShape ).toHaveBeenCalledTimes( 2 );
					expect( world.TakeSdfTaken() ).toEqual( [ 2 ] );
					world.ApplySdf( 200 );
					// an older scene's message: in at once (dropped)
					world.HandleSdf( {
						Type: "chunks", Epoch: 1, Built: [], Removed: [],
					} );
					expect( world.TakeSdfTaken() ).toEqual( [ 1 ] );
					// a new scene, or world, drops what waits: taken all the
					// same
					send( [ "a" ] );
					world.HandleSdf(
						{ Type: "begin", Epoch: 3, Layer: 1, Mask: -1 },
					);
					expect( world.SdfQueued ).toBe( 0 );
					expect( world.TakeSdfTaken() ).toEqual( [ 2 ] );
					now.mockRestore();
				},
			);

			it(
				"applies a complete moving SDF batch before another step",
				() => {
					const { bridge, world } = Setup();
					const chunk = ( key: string, revision: number ) => ( {
						Key: key,
						Positions: new Float32Array(
							[ revision, 0, 0, 1, 0, 0, 0, 0, 1 ],
						),
						Indices: new Uint16Array( 3 ),
					} );

					world.HandleSdf(
						{ Type: "begin", Epoch: 2, Layer: 1, Mask: -1 },
					);
					world.HandleSdf( {
						Type: "chunks", Epoch: 2, Removed: [],
						Built: [
							chunk( "a", 1 ),
							chunk( "b", 1 ),
							chunk( "left", 1 ),
						],
					} );
					world.TakeSdfTaken();
					// An older queued rebuild must never overwrite this
					// complete state.
					world.HandleSdf( {
						Type: "chunks", Epoch: 2, Removed: [],
						Built: [ chunk( "a", 2 ) ],
					} );
					const moving = {
						Type: "chunks" as const, Epoch: 2, Atomic: true,
						Removed: [ "left" ],
						Built: [
							chunk( "a", 3 ),
							chunk( "b", 3 ),
							chunk( "new", 3 ),
						],
					};

					world.HandleSdf( moving );
					// Message handling cannot interleave with Step on the
					// worker thread.
					expect( bridge.SetStaticShape ).toHaveBeenCalledTimes( 2 );
					expect( bridge.RemoveStatic ).toHaveBeenCalledTimes( 1 );
					expect( bridge.AddStaticBody ).toHaveBeenCalledTimes( 4 );
					expect( world.SdfQueued ).toBe( 0 );
					expect( world.TakeSdfTaken() ).toEqual( [ 2, 2 ] );
					world.ApplySdf( Infinity );
					expect( bridge.SetStaticShape ).toHaveBeenCalledTimes( 2 );
				},
			);

			it(
				"publishes sampled SDF state only with a completed step",
				() => {
					const { bridge, world } = Setup();
					world.HandleSdf(
						{ Type: "begin", Epoch: 2, Layer: 1, Mask: -1 },
					);
					world.Step( 0.01 );
					const sample = {
						Version: 7, Ids: new Uint32Array( [ 17 ] ),
						Data: new Float32Array( 20 ),
					};

					sample.Data[0] = 3;
					world.HandleSdf( {
						Type: "chunks", Epoch: 2, Atomic: true,
						Built: [], Removed: [], DynamicState: sample,
					} );
					// A sender reusing its arrays cannot alter applied state.
					sample.Data[0] = 99;
					sample.Ids[0] = 88;
					bridge.Step.mockImplementationOnce( () => {
						throw new Error( "step failed" );
					} );
					expect( () => world.Step( 0.01 ) ).toThrow( "step failed" );
					const state = world.Step( 0.01 ).sdfState!;

					expect( state ).toMatchObject( { Epoch: 2, Version: 7 } );
					expect( [ ...state.Ids ] ).toEqual( [ 17 ] );
					expect( state.Data[0] ).toBe( 3 );
					expect( world.Step( 0.01 ) ).not
						.toHaveProperty( "sdfState" );
					// A stale scene cannot publish a new sample.
					world.HandleSdf( {
						Type: "chunks", Epoch: 1, Atomic: true,
						Built: [], Removed: [], DynamicState: sample,
					} );
					expect( world.Step( 0.01 ) ).not
						.toHaveProperty( "sdfState" );
					// Removal and world recreation invalidate the previous
					// sample.
					world.HandleSdf( {
						Type: "chunks", Epoch: 2, Atomic: true,
						Built: [], Removed: [],
						DynamicState: {
							Version: 8, Ids: new Uint32Array(),
							Data: new Float32Array(),
						},
					} );
					expect( world.Step( 0.01 ).sdfState!.Ids )
						.toHaveLength( 0 );
					world.CreateWorld( { gravity: [ 0, -20, 0 ] } );
					expect( world.Step( 0.01 ).sdfState ).toBeNull();
				},
			);

			it( "reads where the last step's time went", () => {
				const { world } = Setup();

				expect( [ ...world.ReadStepPhases() ] ).toEqual( [1, 2] );
			} );

			it( "asks for the chunks again when the world is recreated", () => {
				const { world } = Setup();
				const reset = vi.fn();

				world.OnSdfReset = reset;
				world.CreateWorld( { gravity: [ 0, -20, 0 ] } );
				expect( reset ).toHaveBeenCalledTimes( 1 );
			} );

			it( "forgets its chunks with the world", () => {
				const { bridge, apply, world } = Setup();

				apply( Chunk( "a" ) );
				world.CreateWorld( { gravity: [ 0, -20, 0 ] } );
				apply( Chunk( "a" ) );
				expect( bridge.AddStaticBody ).toHaveBeenCalledTimes( 2 );
				expect( bridge.SetStaticShape ).not.toHaveBeenCalled();
			} );

			it(
				"acknowledges unchanged queued chunks and forgets reuse across "
					+ "epochs",
				() => {
					const { bridge, world } = Setup();
					const send = ( epoch: number ): void => world.HandleSdf( {
						Type: "chunks", Epoch: epoch, Removed: [],
						Built: [ { Key: "a", Positions: new Float32Array( 9 ),
							Indices: new Uint16Array( 3 ) } ],
					} );

					world.HandleSdf(
						{ Type: "begin", Epoch: 2, Layer: 1, Mask: -1 },
					);
					send( 2 );
					expect( world.TakeSdfTaken() ).toEqual( [ 2 ] );
					send( 2 );
					send( 2 );
					expect( world.TakeSdfTaken() ).toEqual( [ 2 ] );
					world.ApplySdf( Infinity );
					expect( world.TakeSdfTaken() ).toEqual( [ 2 ] );
					expect( world.SdfQueued ).toBe( 0 );
					expect( bridge.AddIndexedMeshShape )
						.toHaveBeenCalledTimes( 1 );
					expect( bridge.SurfaceChanged ).toHaveBeenCalledTimes( 1 );
					world.HandleSdf(
						{ Type: "begin", Epoch: 3, Layer: 1, Mask: -1 },
					);
					send( 2 );
					send( 3 );
					expect( bridge.AddIndexedMeshShape )
						.toHaveBeenCalledTimes( 2 );
					expect( bridge.RemoveStatic ).toHaveBeenCalledTimes( 1 );
				},
			);
		} );
	},
);
