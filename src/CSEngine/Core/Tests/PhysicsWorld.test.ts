// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { BridgeView } from "./helpers";
import { beforeEach, describe, expect, it } from "vitest";

import { CSPhysicsWorldBridge } from "../Source/Workers/Physics/PhysicsWorld";
import * as PhysicsWorldApi from "../Source/Workers/Physics/PhysicsWorld";
import type {
	IPhysicsBridgeExports,
} from "../Source/Workers/Physics/PhysicsBridgeContract";
import {
	EPhysBodyType,
	EPhysObjectKind,
	EPhysOpType,
	EPhysShape,
	EPhysState,
} from "../Source/Workers/Common/CommonEnums";
import type {
	FPhysicsCommand,
	FPhysicsToGameLogicMessage,
} from "../Source/Workers/Protocol/PhysicsGameLogicProtocol";
import {
	BODY_STRIDE,
	CHARACTER_STRIDE,
} from "../Source/Workers/Protocol/TransformProtocol";

/** Just enough of the wasm bridge to observe what PhysicsWorld asks of it. */
class FakeBridge {
	public calls: { name: string; args: ( number | boolean )[]; }[] = [];

	private _nextId = 1;

	public readonly poses = new Map<number, number[]>();

	public readonly linearVelocities = new Map<number, number[]>();

	public stepSnapshot: number[] = [];

	public hullOffset = [0, 0, 0];

	public moveResult = [0, 0, 0, 1, 0, 1, 0, 0, 1, 2, 3];

	private RecordInternal( name: string, args: ( number | boolean )[] ): void {
		this.calls.push( { name, args } );
	}

	public Calls( name: string ): ( number | boolean )[][] {
		return this.calls.filter( ( c ) => c.name === name )
			.map( ( c ) => c.args );
	}

	public SetKinematicTarget = ( ...a: number[] ): void => (
		this.RecordInternal( "SetKinematicTarget", a )
	);

	public CreateWorld = ( ...args: ( number | boolean )[] ): void => (
		this.RecordInternal( "CreateWorld", args )
	);

	public AddBoxShape = ( ...a: number[] ): number => {
		this.RecordInternal( "AddBoxShape", a ); return this._nextId++;
	};

	public AddSphereShape = ( ...a: number[] ): number => {
		this.RecordInternal( "AddSphereShape", a ); return this._nextId++;
	};

	public AddCapsuleShape = ( ...a: number[] ): number => {
		this.RecordInternal( "AddCapsuleShape", a ); return this._nextId++;
	};

	public AddConvexHullShape = (
		_points: number[],
		_mass: number,
	): number[] => [this._nextId++, ...this.hullOffset];

	public AddDynamicBody = ( ...a: number[] ): number => {
		const id = this._nextId++; this.poses.set( id, a.slice( 1, 8 ) );
		this.RecordInternal( "AddDynamicBody", a ); return id;
	};

	public AddKinematicBody = ( ...a: number[] ): number => {
		const id = this._nextId++; this.poses.set( id, a.slice( 1, 8 ) );
		this.RecordInternal( "AddKinematicBody", a ); return id;
	};

	public AddStaticBody = ( ...a: number[] ): number => {
		this.RecordInternal( "AddStaticBody", a ); return this._nextId++;
	};

	public GetBodyPose = ( id: number ): number[] => this.poses.get( id )
		?? [0, 0, 0, 0, 0, 0, 1];

	public SetBodyPose = ( id: number, ...pose: number[] ): void => {
		this.poses.set( id, pose ); this.RecordInternal( "SetBodyPose", [id, ...pose] );
	};

	public GetLinearVelocity = ( id: number ): number[] => (
		this.linearVelocities.get( id ) ?? [0, 0, 0]
	);

	public SetLinearVelocity = ( id: number, ...v: number[] ): void => {
		this.linearVelocities.set( id, v );
		this.RecordInternal( "SetLinearVelocity", [id, ...v] );
	};

	public SetAngularVelocity = ( id: number, ...v: number[] ): void => (
		this.RecordInternal( "SetAngularVelocity", [id, ...v] )
	);

	public SetAwakeState = (): void => undefined;

	public RemoveBody = ( id: number ): void => {
		this.poses.delete( id );
	};

	public MoveCharacter = ( ...a: number[] ): number[] => {
		this.RecordInternal( "MoveCharacter", a ); return this.moveResult;
	};

	public characterStates: number[] = [];

	public SetCharacterController = ( ...a: number[] ): void => (
		this.RecordInternal( "SetCharacterController", a )
	);

	public RemoveCharacterController = ( id: number ): void => (
		this.RecordInternal( "RemoveCharacterController", [id] )
	);

	public SetCharacterIntent = ( ...a: ( number | boolean )[] ): void => (
		this.RecordInternal( "SetCharacterIntent", a )
	);

	public GetCharacterStates = () => (
		BridgeView( Float64Array.from( this.characterStates ) )
	);

	public Step = ( dt: number ) => {
		this.RecordInternal( "Step", [dt] );
		return BridgeView( Float64Array.from( this.stepSnapshot ) );
	};

	public GetLastOverlapEvents = () => BridgeView( new Int32Array( 0 ) );
}

const ZeroTransform: [
	number,
	number,
	number,
	number,
	number,
	number,
	number,
] = [0, 0, 0, 0, 0, 0, 1];

it( "keeps the legacy physics world constructor export", () => {
	expect( PhysicsWorldApi.PhysicsWorld ).toBe(
		PhysicsWorldApi.CSPhysicsWorldBridge,
	);
} );

describe( "PhysicsWorld (physics worker side)", () => {
	let bridge: FakeBridge;
	let world: CSPhysicsWorldBridge;
	let replies: FPhysicsToGameLogicMessage[];

	const apply = ( ...commands: FPhysicsCommand[] ): void => (
		world.ApplyCommands( commands, ( m ) => replies.push( m ) )
	);

	beforeEach( () => {
		bridge = new FakeBridge();
		world = new CSPhysicsWorldBridge( bridge as unknown as IPhysicsBridgeExports );
		world.CreateWorld( { gravity: [0, -20, 0] } );
		replies = [];
	} );

	it( "passes world settings through with the C# defaults", () => {
		expect( bridge.Calls( "CreateWorld" )[0] )
			.toEqual( [0, -20, 0, 8, 1, false, 0.8, 2] );
	} );

	it(
		"keeps complete versioned render poses through sleep, teleport and "
			+ "slot reuse",
		() => {
			expect( world.RenderPoses ).toBeNull();
			world = new CSPhysicsWorldBridge(
				bridge as unknown as IPhysicsBridgeExports,
				true,
			);
			const spawn = (
				entityId: number,
				renderSlot = entityId,
			): FPhysicsCommand => ( {
				operation: EPhysOpType.SpawnBody, entityId,
				bodyType: EPhysBodyType.Dynamic,
				shape: { shape: EPhysShape.Sphere, radius: 1 },
				transform: ZeroTransform, layer: 1, mask: -1,
				objectKind: EPhysObjectKind.Solid, renderSlot,
				renderVersion: entityId,
			} );
			const poses = world.RenderPoses!;
			const row = ( index: number ): number[] => Array.from(
				poses.Data.subarray( index * 10, index * 10 + 10 ),
			);

			// Enough bodies to grow the compact storage, including a slot zero.
			for ( let id = 1; id <= 17; id++ ) {
				apply( spawn( id, id - 1 ) );
			}
			expect( poses.Count ).toBe( 17 );
			expect( row( 0 ) ).toEqual( [0, 1, 1, ...ZeroTransform] );
			const handle = [...bridge.poses.keys()][0]!;

			bridge.stepSnapshot = [
				handle,
				1,
				2,
				3,
				0,
				0,
				0,
				1,
				0,
				0,
				0,
				0,
				0,
				0,
			];
			world.Step( 1 / 60 );
			expect( row( 0 ) ).toEqual( [0, 1, 1, 1, 2, 3, 0, 0, 0, 1] );
			// Sleeping bodies are absent from raw data.
			bridge.stepSnapshot = [];
			expect( world.Step( 1 / 60 ).bodyCount ).toBe( 0 );
			expect( row( 0 ) ).toEqual( [0, 1, 1, 1, 2, 3, 0, 0, 0, 1] );
			apply(
				{ operation: EPhysOpType.SetPose, entityId: 1,
					transform: [9, 8, 7, 0, 0, 1, 0] },
				{ operation: EPhysOpType.BindRenderPose, entityId: 1,
					renderSlot: 0, renderVersion: 50 },
			);
			world.Step( 1 / 60 );
			expect( row( 0 ) ).toEqual( [0, 1, 50, 9, 8, 7, 0, 0, 1, 0] );
			apply( { operation: EPhysOpType.RemoveBody, entityId: 1 } );
			expect( poses.Count ).toBe( 16 );
			expect( row( 0 )[1] ).toBe( 17 );
			// The moved body's index must be repaired, including later
			// teleports.
			apply( { operation: EPhysOpType.SetPose, entityId: 17,
				transform: [4, 5, 6, 0, 0, 0, 1] } );
			expect( row( 0 ).slice( 3, 6 ) ).toEqual( [4, 5, 6] );
			apply( { operation: EPhysOpType.RemoveBody, entityId: 16 } );
			// Replacement, same render slot.
			apply( spawn( 18, 0 ), spawn( 18, 0 ) );
			expect( row( poses.Count - 1 ).slice( 0, 3 ) )
				.toEqual( [0, 18, 18] );
			world.CreateWorld( { gravity: [0, -20, 0] } );
			expect( poses.Count ).toBe( 0 );
			apply( spawn( 19, 0 ) );
			expect( row( 0 ).slice( 0, 3 ) ).toEqual( [0, 19, 19] );
		},
	);

	it(
		"marks only steps after versioned commands, also without a direct port",
		() => {
			const before = world.Step( 1 / 60 );

			expect( before.renderVersion ).toBe( 0 );
			apply( {
				operation: EPhysOpType.SpawnBody, entityId: 1,
				bodyType: EPhysBodyType.Dynamic,
				shape: { shape: EPhysShape.Sphere, radius: 1 },
				transform: ZeroTransform, layer: 1, mask: -1,
				objectKind: EPhysObjectKind.Solid, renderSlot: 0,
				renderVersion: 7,
			} );
			// The old packet is immutable.
			expect( before.renderVersion ).toBe( 0 );
			expect( world.Step( 1 / 60 ).renderVersion ).toBe( 7 );
			apply( {
				operation: EPhysOpType.SetPose, entityId: 1,
				transform: ZeroTransform,
			}, {
				operation: EPhysOpType.BindRenderPose, entityId: 1,
				renderSlot: 0, renderVersion: 8,
			} );
			expect( world.Step( 1 / 60 ).renderVersion ).toBe( 8 );
			expect( world.RenderPoses ).toBeNull();
			world.CreateWorld( { gravity: [0, -20, 0] } );
			expect( world.Step( 1 / 60 ).renderVersion ).toBe( 0 );
		},
	);

	it(
		"excludes unbound, static and kinematic bodies and stores hull entity "
			+ "origins",
		() => {
			world = new CSPhysicsWorldBridge(
				bridge as unknown as IPhysicsBridgeExports,
				true,
			);
			const spawn = {
				operation: EPhysOpType.SpawnBody as const, entityId: 1,
				bodyType: EPhysBodyType.Dynamic,
				shape: {
					shape: EPhysShape.ConvexHull as const,
					points: [0, 0, 0],
				},
				transform: ZeroTransform, layer: 1, mask: -1,
				objectKind: EPhysObjectKind.Solid,
			};

			apply( spawn ); // Missing slot.
			apply( { ...spawn, renderSlot: -1 } );
			apply( { ...spawn, renderSlot: 0 } ); // Missing version.
			apply( { ...spawn, renderSlot: 0, renderVersion: 0 } );
			apply( { ...spawn, renderSlot: 0, renderVersion: 1,
				bodyType: EPhysBodyType.Kinematic } );
			apply( { operation: EPhysOpType.BindRenderPose, entityId: 1,
				renderSlot: 0, renderVersion: 2 } ); // Not a bound dynamic.
			apply( { operation: EPhysOpType.BindRenderPose, entityId: 999,
				renderSlot: 0, renderVersion: 2 } ); // Already removed.
			expect( world.RenderPoses!.Count ).toBe( 0 );
			bridge.hullOffset = [1, 0, 0];
			apply( { ...spawn, renderSlot: 0, renderVersion: 3 } );
			const handle = [...bridge.poses.keys()].at( -1 )!;

			bridge.stepSnapshot = [
				handle,
				5,
				6,
				7,
				0,
				0,
				0,
				1,
				0,
				0,
				0,
				0,
				0,
				0,
			];
			world.Step( 1 / 60 );
			expect( Array.from( world.RenderPoses!.Data.subarray( 0, 10 ) ) )
				.toEqual( [0, 1, 3, 4, 6, 7, 0, 0, 0, 1] );
		},
	);

	it( "caches primitive shapes but not hulls", () => {
		const box = {
			shape: EPhysShape.Box as const,
			size: [1, 1, 1] as [number, number, number],
		};

		for ( const entityId of [1, 2] ) {
			apply(
				{
					operation: EPhysOpType.SpawnBody,
					entityId,
					bodyType: EPhysBodyType.Static,
					shape: box,
					transform: ZeroTransform,
					layer: 1,
					mask: -1,
					objectKind: EPhysObjectKind.Solid,
				},
			);
		}
		expect( bridge.Calls( "AddBoxShape" ) ).toHaveLength( 1 );
		world.CreateWorld( { gravity: [0, -20, 0] } );
		apply(
			{
				operation: EPhysOpType.SpawnBody,
				entityId: 3,
				bodyType: EPhysBodyType.Static,
				shape: box,
				transform: ZeroTransform,
				layer: 1,
				mask: -1,
				objectKind: EPhysObjectKind.Solid,
			},
		);
		expect( bridge.Calls( "AddBoxShape" ) ).toHaveLength( 2 );
	} );

	it(
		"sends a kinematic target to the physics in one call: no velocity "
			+ "derived here, no teleport",
		() => {
			const shape = {
				shape: EPhysShape.Box as const,
				size: [4, 0.4, 4] as [number, number, number],
			};
			apply(
				{
					operation: EPhysOpType.SpawnBody,
					entityId: 5,
					bodyType: EPhysBodyType.Kinematic,
					shape,
					transform: ZeroTransform,
					layer: 1,
					mask: -1,
					objectKind: EPhysObjectKind.Solid,
				},
			);
			// shape id 1, body id 2
			const bodyId = bridge.Calls( "AddKinematicBody" ).length ? 2 : 0;

			apply(
				{
					operation: EPhysOpType.SetKinematicTarget,
					entityId: 5,
					transform: [0, 0.5, 0, 0, 0, 0, 1],
				},
			);
			world.Step( 0.5 );

			expect( bridge.Calls( "SetKinematicTarget" ) )
				.toEqual( [[bodyId, 0, 0.5, 0, 0, 0, 0, 1]] );
			expect( bridge.Calls( "SetLinearVelocity" ) ).toEqual( [] );
			expect( bridge.Calls( "SetBodyPose" ) ).toEqual( [] );
		},
	);

	describe( "a character moved by the physics itself", () => {
		const capsule = {
			shape: EPhysShape.Capsule as const,
			radius: 0.5,
			cylinderLength: 1,
		};
		const profile = {
			GroundAcceleration: 1, MaxSpeed: 2, GroundFriction: 3,
			AirAcceleration: 4, AirMaxSpeed: 5, AirControl: 6,
			JumpHeight: 7, JumpBufferTime: 8, CoyoteTime: 9,
		};

		beforeEach( () => apply(
			{
				operation: EPhysOpType.SpawnBody,
				entityId: 9,
				bodyType: EPhysBodyType.Kinematic,
				shape: capsule,
				transform: [1, 2, 3, 0, 0, 0, 1],
				layer: 2,
				mask: -1,
				objectKind: EPhysObjectKind.Character,
			},
		) );

		it(
			"hands it over with its preset, profile, layers and options",
			() => {
				apply( {
					operation: EPhysOpType.SetCharacterMover,
					entityId: 9,
					mover: {
						preset: 5, profile, doom3JumpHeightInches: 90,
						layer: 4294967295, mask: 3,
					},
				} );
				// body 2 (shape 1): radius, cylinder, layers, options, preset,
				// profile, doom 3 jump
				expect( bridge.Calls( "SetCharacterController" ) ).toEqual( [[
					2, 0.5, 1, -1, 3, 4, 0.015, 46, 0.08, 5,
					1, 2, 3, 4, 5, 6, 7, 8, 9, 90,
				]] );
			},
		);

		it( "forwards the intent, with a velocity only when one is set", () => {
			apply(
				{
					operation: EPhysOpType.CharacterIntent,
					entityId: 9, wish: [1, 0, 0], jump: true, noclip: false,
					noclipSpeed: 10,
				},
			);
			// not handed over yet: nothing to forward
			expect( bridge.Calls( "SetCharacterIntent" ) ).toEqual( [] );

			apply(
				{
					operation: EPhysOpType.SetCharacterMover,
					entityId: 9,
					mover: {
						preset: 1, profile, doom3JumpHeightInches: 90, layer: 1,
						mask: 1, options: { skinWidth: 0.02 },
					},
				},
				{
					operation: EPhysOpType.CharacterIntent,
					entityId: 9, wish: [1, 0, 0], jump: true, noclip: false,
					noclipSpeed: 10,
				},
				{
					operation: EPhysOpType.CharacterIntent,
					entityId: 9, wish: [0, 0, 1], jump: false, noclip: true,
					noclipSpeed: 10, velocity: [0, 12, 0],
				},
			);
			expect( bridge.Calls( "SetCharacterController" )[0]![6] )
				.toBe( 0.02 );
			expect( bridge.Calls( "SetCharacterIntent" ) ).toEqual( [
				[2, 1, 0, 0, true, false, 10, false, 0, 0, 0],
				[2, 0, 0, 1, false, true, 10, true, 0, 12, 0],
			] );
		} );

		it(
			"reads its state back after the step instead of moving it here",
			() => {
				apply(
					{
						operation: EPhysOpType.SetCharacterMover,
						entityId: 9,
						mover: {
							preset: 1, profile, doom3JumpHeightInches: 90,
							layer: 1, mask: 1,
						},
					},
					{
						operation: EPhysOpType.MoveCharacter,
						entityId: 9, velocity: [0, 0, -5], layer: 1, mask: 1,
					},
				);
				// body 2, at (4, 5, 6) going (1, 0, 0), on the floor of entity
				// 7; and a body the world does not know
				bridge.characterStates = [
					2, 4, 5, 6, 1, 0, 0, 1, 0, 1, 0, 7,
					99, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0,
				];
				bridge.stepSnapshot = [
					2,
					9,
					9,
					9,
					0,
					0,
					0,
					1,
					0,
					0,
					0,
					0,
					0,
					0,
				];
				const result = world.Step( 1 / 60 );

				expect( bridge.Calls( "MoveCharacter" ) ).toEqual( [] );
				const c = new Float64Array( result.characters );
				// (a pooled buffer: room to spare, the count says what is used)
				expect( Array.from( c ).slice( 0, 9 ) )
					.toEqual( [9, 1, 0, 1, 0, 7, 1, 0, 0] );
				// drawn where the physics put the character
				expect( Array.from( new Float64Array( result.bodies ) )
					.slice( 1, 4 ) ).toEqual( [4, 5, 6] );
			},
		);

		it( "is taken back, and an unknown entity is ignored", () => {
			apply(
				{
					operation: EPhysOpType.SetCharacterMover,
					entityId: 9,
					mover: {
						preset: 1, profile, doom3JumpHeightInches: 90, layer: 1,
						mask: 1,
					},
				},
				{
					operation: EPhysOpType.SetCharacterMover,
					entityId: 9,
					mover: null,
				},
				{
					operation: EPhysOpType.SetCharacterMover,
					entityId: 50,
					mover: null,
				},
				{
					operation: EPhysOpType.MoveCharacter,
					entityId: 9, velocity: [0, 0, -5], layer: 1, mask: 1,
				},
			);
			world.Step( 1 / 60 );
			expect( bridge.Calls( "RemoveCharacterController" ) )
				.toEqual( [[2]] );
			expect( bridge.Calls( "MoveCharacter" ) ).toHaveLength( 1 );
		} );
	} );

	it(
		"moves a character: sweeps from the body pose, reports floor state and "
			+ "clipped velocity",
		() => {
			const capsule = {
				shape: EPhysShape.Capsule as const,
				radius: 0.5,
				cylinderLength: 1,
			};
			apply(
				{
					operation: EPhysOpType.SpawnBody,
					entityId: 9,
					bodyType: EPhysBodyType.Kinematic,
					shape: capsule,
					transform: [1, 2, 3, 0, 0, 0, 1],
					layer: 2,
					mask: -1,
					objectKind: EPhysObjectKind.Character,
				},
			);

			apply(
				{
					operation: EPhysOpType.MoveCharacter,
					entityId: 9,
					velocity: [0, 0, -5],
					layer: 2,
					mask: -1,
				},
			);
			const result = world.Step( 1 / 60 );

			const call = bridge.Calls( "MoveCharacter" )[0]!;
			// pose + velocity
			expect( call.slice( 1, 7 ) ).toEqual( [1, 2, 3, 0, 0, -5] );
			// radius, cylinderLength, layer, mask
			expect( call.slice( 8, 12 ) ).toEqual( [0.5, 1, 2, -1] );
			// CharacterMoveOptions defaults
			expect( call.slice( 12 ) ).toEqual( [4, 0.015, 46, 0.08] );

			const c = new Float64Array( result.characters );
			expect( result.characterCount ).toBe( 1 );
			// id, floor, normal, ground, velocity
			expect( Array.from( c.slice( 0, CHARACTER_STRIDE ) ) )
				.toEqual( [9, 1, 0, 1, 0, 0, 1, 2, 3] );
		},
	);

	it(
		"reports a character at its own authoritative position, not the "
			+ "integrated body pose",
		() => {
			const capsule = {
				shape: EPhysShape.Capsule as const,
				radius: 0.5,
				cylinderLength: 1,
			};
			apply(
				{
					operation: EPhysOpType.SpawnBody,
					entityId: 9,
					bodyType: EPhysBodyType.Kinematic,
					shape: capsule,
					transform: [0, 1, 0, 0, 0, 0, 1],
					layer: 2,
					mask: -1,
					objectKind: EPhysObjectKind.Character,
				},
			);
			const bodyId = 2; // capsule shape id 1, body id 2

			// MoveCharacter says the character ends at x = 1. CSPhysics then
			// integrates the kinematic body by its velocity, so the body pose
			// after Step() is further along (x = 1.5) - reporting THAT would
			// make the character move twice per tick.
			bridge.moveResult = [1, 1, 0, 1, 0, 1, 0, 0, 30, 0, 0];
			apply(
				{
					operation: EPhysOpType.MoveCharacter,
					entityId: 9,
					velocity: [30, 0, 0],
					layer: 2,
					mask: -1,
				},
			);
			bridge.stepSnapshot = [
				bodyId,
				1.5,
				1,
				0,
				0,
				0,
				0,
				1,
				...new Array( 6 ).fill( 0 ),
			];
			const result = world.Step( 1 / 60 );
			expect(
				Array.from( new Float64Array( result.bodies ).slice( 0, 4 ) ),
			)
				.toEqual( [9, 1, 1, 0] );

			// And the next move starts from x = 1 (own position), not from the
			// integrated pose.
			apply(
				{
					operation: EPhysOpType.MoveCharacter,
					entityId: 9,
					velocity: [0, 0, 0],
					layer: 2,
					mask: -1,
				},
			);
			world.Step( 1 / 60 );
			expect( bridge.Calls( "MoveCharacter" )[1]![1] ).toBe( 1 );
		},
	);

	it( "forwards all six velocity components of a body snapshot", () => {
		const box = {
			shape: EPhysShape.Box as const,
			size: [1, 1, 1] as [number, number, number],
		};
		apply(
			{
				operation: EPhysOpType.SpawnBody,
				entityId: 4,
				bodyType: EPhysBodyType.Dynamic,
				shape: box,
				transform: ZeroTransform,
				layer: 1,
				mask: -1,
				objectKind: EPhysObjectKind.Solid,
				mass: 1,
			},
		);
		bridge.stepSnapshot = [
			2,
			0,
			0,
			0,
			0,
			0,
			0,
			1, /* linear */ 1,
			2,
			3, /* angular */ 4,
			5,
			6,
		];
		const result = world.Step( 1 / 60 );
		expect(
			Array.from(
				new Float64Array( result.bodies ).slice( 0, BODY_STRIDE ),
			),
		).toEqual( [4, 0, 0, 0, 0, 0, 0, 1, 1, 2, 3, 4, 5, 6] );
	} );

	it(
		"carries a character along with the moving platform it stood on last "
			+ "tick",
		() => {
			const capsule = {
				shape: EPhysShape.Capsule as const,
				radius: 0.5,
				cylinderLength: 1,
			};
			const box = {
				shape: EPhysShape.Box as const,
				size: [4, 0.4, 4] as [number, number, number],
			};
			apply(
				{
					operation: EPhysOpType.SpawnBody,
					entityId: 1,
					bodyType: EPhysBodyType.Kinematic,
					shape: box,
					transform: ZeroTransform,
					layer: 1,
					mask: -1,
					objectKind: EPhysObjectKind.Solid,
				},
			);
			apply(
				{
					operation: EPhysOpType.SpawnBody,
					entityId: 2,
					bodyType: EPhysBodyType.Kinematic,
					shape: capsule,
					transform: [0, 1, 0, 0, 0, 0, 1],
					layer: 2,
					mask: -1,
					objectKind: EPhysObjectKind.Character,
				},
			);

			// Tick 1: character lands on entity 1 (ground id in the result).
			bridge.moveResult = [0, 1, 0, 1, 0, 1, 0, 1, 0, 0, 0];
			apply(
				{
					operation: EPhysOpType.MoveCharacter,
					entityId: 2,
					velocity: [0, 0, 0],
					layer: 2,
					mask: -1,
				},
			);
			world.Step( 0.1 );

			// The platform now moves at 2 m/s along +X; tick 2 must shift the
			// sweep's start position by 2 * dt.
			// shape 1, body 2 (box); capsule shape 3, body 4
			const platformBodyId = 2;
			bridge.linearVelocities.set( platformBodyId, [2, 0, 0] );
			apply(
				{
					operation: EPhysOpType.MoveCharacter,
					entityId: 2,
					velocity: [0, 0, 0],
					layer: 2,
					mask: -1,
				},
			);
			world.Step( 0.1 );

			const second = bridge.Calls( "MoveCharacter" )[1]!;
			// started at x = 0, carried 2 m/s * 0.1 s
			expect( second[1] ).toBeCloseTo( 0.2, 6 );
		},
	);

	it( "undoes a convex hull's centroid offset when reporting poses", () => {
		bridge.hullOffset = [0, 0.25, 0];
		const hull = {
			shape: EPhysShape.ConvexHull as const,
			points: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1],
		};
		apply(
			{
				operation: EPhysOpType.SpawnBody,
				entityId: 3,
				bodyType: EPhysBodyType.Dynamic,
				shape: hull,
				transform: [0, 1, 0, 0, 0, 0, 1],
				layer: 1,
				mask: -1,
				objectKind: EPhysObjectKind.Solid,
				mass: 1,
			},
		);

		// The body was created at source origin + offset...
		expect( bridge.Calls( "AddDynamicBody" )[0]!.slice( 1, 4 ) )
			.toEqual( [0, 1.25, 0] );

		// ...and the snapshot reports the origin again, not the centroid.
		const bodyId = 2; // hull shape id 1, body id 2
		bridge.stepSnapshot = [
			bodyId,
			0,
			1.25,
			0,
			0,
			0,
			0,
			1,
			...new Array( 6 ).fill( 0 ),
		];
		const result = world.Step( 1 / 60 );
		const view = new Float64Array( result.bodies );
		expect( result.bodyCount ).toBe( 1 );
		expect( view.length ).toBeGreaterThanOrEqual( BODY_STRIDE );
		expect( Array.from( view.slice( 0, 4 ) ) ).toEqual( [3, 0, 1, 0] );
	} );

	it(
		"answers sync markers in order, after the commands queued before them",
		() => {
			apply( { operation: EPhysOpType.Sync, token: 42 } );
			expect( replies )
				.toEqual( [{ state: EPhysState.SyncAck, token: 42 }] );
		},
	);
} );
