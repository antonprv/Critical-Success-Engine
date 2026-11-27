// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
	LoadNativePhysics, NativeBridge, type IPhysicsNativeModule,
} from "../Source/Workers/Physics/PhysicsNativeBridge";
import { ReadView } from "../Source/Workers/Physics/PhysicsBridgeContract";
import { CSPhysicsWorldBridge } from "../Source/Workers/Physics/PhysicsWorld";
import { EPhysBodyType, EPhysObjectKind, EPhysOpType, EPhysShape } from "../Source/Workers/Common/CommonEnums";

/**
 * The native physics library, when it was published here (dotnet publish -c
 * Release -r win-x64 / linux-x64 in Modules/Physics/Native).
 */
const Library = [
	"win-x64/publish/PhysicsBridge.dll",
	"linux-x64/publish/PhysicsBridge.so",
]
	.map( ( file ) => join(
		import.meta.dirname, "..", "..", "Binaries", "PhysicsNative", "Release",
		"net10.0", file,
	) )
	.find( ( path ) => existsSync( path ) );

describe( "the native physics (desktop)", () => {
	it(
		"gives PhysicsWorld the bridge's surface: views handed out again, the "
			+ "SDF chunk written through ChunkWrite",
		() => {
			const native = {
				AddBoxShape: vi.fn( () => 3 ),
				Step: vi.fn( () => Float64Array.of( 1, 2 ) ),
				GetLastOverlapEvents: vi.fn( () => Int32Array.of( 7 ) ),
				GetCharacterStates: vi.fn( () => new Float64Array( 12 ) ),
				GetStepPhases: vi.fn( () => new Float64Array( 10 ) ),
				QueryResult: vi.fn( () => new Float64Array( 12 ) ),
				ChunkWrite: vi.fn(),
			} as unknown as IPhysicsNativeModule;
			const bridge = NativeBridge( native );

			expect( bridge.AddBoxShape( 1, 1, 1 ) ).toBe( 3 );
			const step = bridge.Step( 0.02 );

			expect( step.length ).toBe( 2 );
			expect( [ ...ReadView( step ) ] ).toEqual( [ 1, 2 ] );
			// read and disposed: empty until the next step, the same object
			expect( step.length ).toBe( 0 );
			expect( bridge.Step( 0.02 ) ).toBe( step );
			expect( [ ...ReadView( bridge.GetLastOverlapEvents() ) ] )
				.toEqual( [7] );
			expect( ReadView( bridge.GetCharacterStates() ) )
				.toHaveLength( 12 );
			expect( ReadView( bridge.GetStepPhases() ) ).toHaveLength( 10 );
			// the answer array: asked of the module once, then the same one
			const query = bridge.QueryResult();

			expect( bridge.QueryResult() ).toBe( query );
			expect( native.QueryResult ).toHaveBeenCalledTimes( 1 );
			const chunk = bridge.ChunkBuffer( 6 );
			const bytes = Uint8Array.of( 1, 2 );

			chunk.set( bytes );
			chunk.set( bytes, 4 );
			chunk.dispose();
			expect( chunk.length ).toBe( 6 );
			expect( native.ChunkWrite ).toHaveBeenCalledWith( 6, bytes, 0 );
			expect( native.ChunkWrite ).toHaveBeenCalledWith( 6, bytes, 4 );

			const dlopen = vi.fn( ( module: { exports: unknown; } ) => {
				module.exports = native;
			} );

			expect(
				LoadNativePhysics( "physics.node", dlopen )
					.AddBoxShape( 1, 1, 1 ),
			)
				.toBe( 3 );
			expect( dlopen )
				.toHaveBeenCalledWith( expect.anything(), "physics.node" );
			// no library there: the platform's loader says so
			expect(
				() => LoadNativePhysics(
					join( import.meta.dirname, "none.node" ),
				),
			)
				.toThrow();
		},
	);

	it.skipIf( !Library )(
		"steps legacy game commands in a Blender solver and publishes the same pose to the game and renderer",
		() => {
			const bridge = LoadNativePhysics( Library! );
			const world = new CSPhysicsWorldBridge( bridge, true );

			try {
				world.ApplyCommands( [
					{ operation: EPhysOpType.ResetWorld, settings: {
						gravity: [0, -10, 0], zUp: true, legacyGameCoordinates: true,
					} },
					{ operation: EPhysOpType.SpawnBody, entityId: 1, bodyType: EPhysBodyType.Static,
						shape: { shape: EPhysShape.Box, size: [20, 1, 20] },
						transform: [0, -0.5, 0, 0, 0, 0, 1], layer: 1, mask: -1, objectKind: EPhysObjectKind.Solid,
					},
					{ operation: EPhysOpType.SpawnBody, entityId: 2, bodyType: EPhysBodyType.Dynamic,
						shape: { shape: EPhysShape.Box, size: [1, 1, 1] },
						transform: [2, 3, -4, 0, 0, 0, 1], layer: 1, mask: -1, objectKind: EPhysObjectKind.Solid,
						renderSlot: 5, renderVersion: 1,
					},
				], () => undefined );
				const airborne = world.Step( 1 / 60 );
				expect( Array.from( new Float64Array( airborne.bodies ).slice( 1, 4 ) ) )
					.toEqual( Array.from( world.RenderPoses!.Data.slice( 3, 6 ) ) );
				for ( let i = 0; i < 180; i++ ) {
					world.Step( 1 / 60 );
				}
				expect( bridge.GetBodyPose( 1 )[0] ).toBeCloseTo( 2, 2 );
				expect( bridge.GetBodyPose( 1 )[1] ).toBeCloseTo( 4, 2 );
				expect( bridge.GetBodyPose( 1 )[2] ).toBeCloseTo( 0.5, 2 );
				expect( world.RenderPoses!.Data[4] ).toBeCloseTo( 0.5, 2 );
				expect( world.RenderPoses!.Data[5] ).toBeCloseTo( -4, 2 );

				world.ApplyCommands( [
					{ operation: EPhysOpType.ResetWorld, settings: { gravity: [0, -10, 0] } },
				], () => undefined );
				expect( world.RenderPoses!.Count ).toBe( 0 );
				expect( world.Step( 1 / 60 ).bodyCount ).toBe( 0 );
			} finally {
				bridge.DestroyWorld();
			}
		},
	);

	it.skipIf( !Library )(
		"runs a Blender world through the real native bridge and can reset to Y-up",
		() => {
			const bridge = LoadNativePhysics( Library! );
			const all = -1;
			const world = new CSPhysicsWorldBridge( bridge );

			try {
				expect( bridge.CreateWorldZUp ).toBeTypeOf( "function" );
				world.CreateWorld( { gravity: [0, 0, -10], zUp: true } );
				const ground = bridge.AddBoxShape( 200, 200, 2 );
				bridge.AddStaticBody( ground, 0, 0, -1, 0, 0, 0, 1, all, all, 1, 0 );
				const capsule = bridge.AddCapsuleShape( 0.4, 1 );
				const pitch = Math.SQRT1_2;
				const character = bridge.AddKinematicBody( capsule, 0, 0, 2, pitch, 0, 0, pitch, all, all, 9, 1 );
				const landed = bridge.MoveCharacter( character, 0, 0, 2, 0, 0, -10, 0.2, 0.4, 1, all, all, 4, 0.02, 45, 0.1 );
				expect( landed[3] ).toBe( 1 );
				expect( landed[6] ).toBeCloseTo( 1 );
				expect( landed[2] ).toBeCloseTo( 0.9, 1 );

				world.HandleSdf( { Type: "begin", Epoch: 1, Layer: all, Mask: all } );
				world.HandleSdf( {
					Type: "chunks", Epoch: 1, Removed: [],
					Built: [{
						Key: "floor",
						Positions: Float32Array.of( -2, 10, -2, 2, 10, -2, 2, 10, 2, -2, 10, 2 ),
						Indices: Uint16Array.of( 0, 2, 1, 0, 3, 2 ),
					}],
				} );
				bridge.SweepSphereCast( 0, 0, 20, 0, 0, -1, 30, 0.25, all, all, 0 );
				const hit = bridge.QueryResult();
				expect( hit[0] ).toBe( 1 );
				expect( hit[9] ).toBeCloseTo( 1 );
				expect( hit[10] ).toBeCloseTo( 9.75, 2 );

				world.CreateWorld( { gravity: [0, -10, 0] } );
				const legacyGround = bridge.AddBoxShape( 200, 2, 200 );
				bridge.AddStaticBody( legacyGround, 0, -1, 0, 0, 0, 0, 1, all, all, 1, 0 );
				const legacyCapsule = bridge.AddCapsuleShape( 0.4, 1 );
				const legacyCharacter = bridge.AddKinematicBody( legacyCapsule, 0, 2, 0, 0, 0, 0, 1, all, all, 9, 1 );
				const legacyLanded = bridge.MoveCharacter( legacyCharacter, 0, 2, 0, 0, -10, 0, 0.2, 0.4, 1, all, all, 4, 0.02, 45, 0.1 );
				expect( legacyLanded[3] ).toBe( 1 );
				expect( legacyLanded[5] ).toBeCloseTo( 1 );
				expect( legacyLanded[1] ).toBeCloseTo( 0.9, 1 );
			} finally {
				bridge.DestroyWorld();
			}
		},
	);

	it.skipIf( !Library )(
		"the real library: a box falls and rests on the ground, a sphere cast "
			+ "hits an SDF chunk's triangles, a failing call is an Error",
		() => {
			const bridge = LoadNativePhysics( Library! );

			bridge.CreateWorld( 0, -9.81, 0, 8, 1, false, 1, 2 );
			const ground = bridge.AddBoxShape( 20, 1, 20 );

			bridge.AddStaticBody(
				ground,
				0,
				-0.5,
				0,
				0,
				0,
				0,
				1,
				1,
				0xffff,
				7,
				0,
			);
			const box = bridge.AddDynamicBody(
				bridge.AddBoxShape( 1, 1, 1 ),
				0, 5, 0, 0, 0, 0, 1, 1, 1, 0xffff, 8, 0, false,
			);
			const first = ReadView( bridge.Step( 1 / 60 ) );

			// [id, position, rotation, velocities] of the moving box
			expect( first[0] ).toBe( box );
			for ( let i = 0; i < 180; i++ ) {
				ReadView( bridge.Step( 1 / 60 ) );
			}
			expect( bridge.GetBodyPose( box )[1] ).toBeCloseTo( 0.5, 2 );

			// a chunk: a 4 x 4 square at y = 10 (two triangles, counter-
			// clockwise seen from above), its float positions then 16-bit
			// indices
			const positions = Float32Array.of(
				-2, 10, -2, 2, 10, -2, 2, 10, 2, -2, 10, 2,
			);
			const indices = Uint16Array.of( 0, 2, 1, 0, 3, 2 );
			const view = bridge.ChunkBuffer(
				positions.byteLength + indices.byteLength,
			);

			view.set( new Uint8Array( positions.buffer ) );
			view.set( new Uint8Array( indices.buffer ), positions.byteLength );
			view.dispose();
			const square = bridge.AddIndexedMeshShape(
				positions.byteLength,
				indices.byteLength,
			);

			bridge.AddStaticBody(
				square,
				0,
				0,
				0,
				0,
				0,
				0,
				1,
				1,
				0xffff,
				9,
				0,
			);
			// down from y = 20: hits the square at 10 (distance 10 - radius)
			const hit = bridge.QueryResult();

			bridge.SweepSphereCast(
				0,
				20,
				0,
				0,
				-1,
				0,
				50,
				0.25,
				1,
				0xffff,
				0,
			);
			expect( hit[0] ).toBe( 1 );
			expect( hit[10] ).toBeCloseTo( 9.75, 2 );
			// the same array, answered again in place
			bridge.SweepSphereCast( 5, 20, 5, 0, 1, 0, 50, 0.25, 1, 0xffff, 0 );
			expect( hit[0] ).toBe( 0 );
			expect( () => bridge.SurfaceChanged( 999 ) )
				.toThrow( /KeyNotFoundException/ );
			bridge.DestroyWorld();
		},
	);
} );
