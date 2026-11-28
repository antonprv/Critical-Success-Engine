// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { MakeEngine } from "./engine";
import {
	EPhysBodyType,
	EPhysOpType,
	EPhysShape,
	EPhysState,
} from "../Source/Workers/Common/CommonEnums";
import { FQuat } from "../Source/Engine/Math/Quat";
import {
	LegacyPhysicsShape,
} from "../Source/Engine/Services/PhysicsShapeBasis";
import type {
	FPhysicsShapeDescriptor,
} from "../Source/Workers/Protocol/PhysicsGameLogicProtocol";

describe( "Blender spawn boundaries", () => {
	it(
		"emits converted gravity and explicit wire flags, then acknowledges "
			+ "reset",
		async () => {
			const t = MakeEngine();
			const settings = {
				gravity: [1, 2, 3] as [number, number, number],
				substeps: 3,
			};
			const reset = t.physics.ResetWorld( settings );
			const commands = t.Commands();
			expect(
				commands.find( c => c.operation === EPhysOpType.ResetWorld ),
			)
				.toMatchObject( { settings: { gravity: [1, 3, -2], substeps: 3,
					zUp: true, legacyGameCoordinates: true } } );
			const sync = commands.find( c => c.operation === EPhysOpType.Sync )!;

			if ( sync.operation !== EPhysOpType.Sync ) {
				throw new Error(
					"Missing sync",
				);
			}
			t.physics.HandleMessage(
				{ state: EPhysState.SyncAck, token: sync.token },
			);
			await reset;
			expect( settings.gravity ).toEqual( [1, 2, 3] );
			expect( t.physics.Gravity.ToTuple() ).toEqual( settings.gravity );
		},
	);
	it(
		"copies pose, shape and initial state without changing the caller",
		() => {
			const t = MakeEngine();
			const rotation = FQuat.FromYawPitch( 0.7, -0.3 ).ToTuple();
			const args = { entityId: 900, bodyType: EPhysBodyType.Dynamic,
				shape: {
					shape: EPhysShape.Box as const,
					size: [2, 3, 5] as [number, number, number],
				},
				transform: [7, 11, 13, ...rotation] as [
					number,
					number,
					number,
					number,
					number,
					number,
					number,
				],
				layer: 1, mask: 7, mass: 4, renderSlot: 9 };
			const before = structuredClone( args );
			t.physics.SpawnBody( args );
			const command = t.Commands()
				.find( c => c.operation === EPhysOpType.SpawnBody )!;
			expect( command ).toMatchObject( { shape: { size: [2, 5, 3] },
				transform: [
					7,
					13,
					-11,
					rotation[0],
					rotation[2],
					-rotation[1],
					rotation[3],
				],
				layer: 1, mask: 7, mass: 4, renderSlot: 9 } );
			expect( t.physics.GetBodyState( 900 )!.Position.ToTuple() )
				.toEqual( [7, 11, 13] );
			expect( args ).toEqual( before );
		},
	);

	it(
		"converts asymmetric hulls and mesh scales, preserving source arrays",
		() => {
			const shapes: FPhysicsShapeDescriptor[] = [
				{
					shape: EPhysShape.ConvexHull,
					points: [2, 3, 5, -7, -11, -13],
				},
				{
					shape: EPhysShape.TriangleMesh,
					vertices: [2, 3, 5],
					scale: [7, 11, 13],
				},
				{ shape: EPhysShape.Sphere, radius: 2 },
				{ shape: EPhysShape.Capsule, radius: 2, cylinderLength: 5 },
				{ shape: EPhysShape.Cylinder, radius: 2, height: 5 },
			];
			const before = structuredClone( shapes );
			expect( shapes.map( LegacyPhysicsShape ) ).toEqual( [
				{
					shape: EPhysShape.ConvexHull,
					points: [2, 5, -3, -7, -13, 11],
				},
				{
					shape: EPhysShape.TriangleMesh,
					vertices: [2, 5, -3],
					scale: [7, 13, 11],
				},
				...before.slice( 2 ),
			] );
			expect( shapes ).toEqual( before );
		},
	);

	it(
		"replaces native gravity on reset without changing retained views",
		async () => {
			const t = MakeEngine();
			const gravity = t.physics.Gravity;
			t.physics.Failed = true;
			for ( const value of [[1, 2, 3], [-1, -2, -3], [0, 0, 0]] as [
				number,
				number,
				number,
			][] ) {
				await t.physics.ResetWorld( { gravity: value, substeps: 3 } );
				expect( t.physics.Gravity ).toBe( gravity );
				expect( gravity.ToTuple() ).toEqual( value );
				expect( t.physics.LegacyGravity.ToTuple() )
					.toEqual(
						[value[0], value[2], value[1] === 0 ? 0 : -value[1]],
					);
			}
		},
	);
} );
