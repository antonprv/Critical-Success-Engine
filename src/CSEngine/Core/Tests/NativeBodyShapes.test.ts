// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { Shapes } from "../Source/Engine/Core/Shapes";
import {
	StaticBody,
	KinematicBody,
} from "../Source/Engine/Components/Physics/PhysicsBodies";
import { TriggerArea } from "../Source/Engine/Components/Physics/TriggerAreas";
import {
	NativePhysicsShape,
	LegacyPhysicsShape,
} from "../Source/Engine/Services/PhysicsShapeBasis";
import { EPhysOpType } from "../Source/Workers/Common/CommonEnums";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import { ToRuntimeScene } from "../Source/Engine/Scenes/SceneCoordinates";
import { MakeEngine } from "./engine";

const oldShapes = [
	Shapes.Box( 2, 3, 5 ), Shapes.Sphere( 2 ), Shapes.Capsule( 2, 7 ),
	Shapes.Cylinder( 2, 7 ),
	Shapes.ConvexHull( [1, 2, 3, 4, 5, 6, -2, -3, -5] ),
	Shapes.TriangleMesh( [1, 2, 3, 4, 5, 6, -2, -3, -5], [2, -3, 5] ),
];

describe( "Native body component shapes", () => {
	it(
		"round-trips all shapes including signed mesh scale and packed "
			+ "vertices without mutation",
		() => {
			const before = structuredClone( oldShapes );
			const native = oldShapes.map( NativePhysicsShape );
			expect( native[0] ).toEqual( Shapes.Box( 2, 5, 3 ) );
			expect( native[4] )
				.toEqual(
					Shapes.ConvexHull( [1, -3, 2, 4, -6, 5, -2, 5, -3] ),
				);
			expect( native[5] )
				.toEqual(
					Shapes.TriangleMesh(
						[1, -3, 2, 4, -6, 5, -2, 5, -3],
						[2, 5, -3],
					),
				);
			expect( native.map( LegacyPhysicsShape ) ).toEqual( before );
			expect( oldShapes ).toEqual( before );
		},
	);

	for ( const coordinateVersion of [1, 2] as const ) {
		it(
			`loads version ${ coordinateVersion } shapes, spawns and reuses `
				+ "through the native boundary",
			() => {
				const shapes = coordinateVersion === 1
					? oldShapes
					: oldShapes.map( NativePhysicsShape );
				const source = {
					id: "s",
					name: "S",
					description: "",
					coordinateVersion,
					entities: shapes.map(
						( shape, i ) => Ent(
							`Body ${ i }`,
							[
								Comp(
									StaticBody,
									{
										Shape: shape,
									},
								),
							],
							{ coordinateVersion: 2, position: [7, 11, 13] },
						),
					),
				};
				const before = JSON.stringify( source );
				const ready = ToRuntimeScene( source );
				expect( ToRuntimeScene( ready ) ).toEqual( ready );
				const t = MakeEngine();
				const entities = ready.entities.map( e => t.world.Spawn( e ) );
				t.world.FlushLifecycle();
				const sent = t.Commands()
					.filter( c => c.operation === EPhysOpType.SpawnBody );
				expect( sent.map( c => c.shape ) ).toEqual( oldShapes );
				for ( const command of sent ) {
					expect( command.transform.slice( 0, 3 ) )
						.toEqual( [7, 13, -11] );
					expect( command )
						.toMatchObject(
							{ bodyType: 0 },
						);
				}
				entities.forEach( ( e, i ) => {
					expect( e.RequireComponent( StaticBody ).Shape )
						.toEqual( NativePhysicsShape( oldShapes[i]! ) );
					e.Active = false;
					e.Active = true;
				} );
				expect(
					t.Commands()
						.filter( c => c.operation === EPhysOpType.SpawnBody )
						.map( c => c.shape ),
				).toEqual( oldShapes );
				expect( JSON.stringify( source ) ).toBe( before );
			},
		);
	}

	it(
		"accepts native shapes assigned by a derived component during Awake",
		() => {
			class Generated extends StaticBody {
				public override Awake(): void {
					this.Shape = Shapes.Box( 2, 3, 5 );
					super.Awake();
				}
			}
			const t = MakeEngine();
			const entity = t.world.Spawn(
				Ent( "Generated", [Comp( Generated )] ),
			);
			t.world.FlushLifecycle();
			expect( entity.RequireComponent( Generated ).Shape )
				.toEqual( Shapes.Box( 2, 3, 5 ) );
			expect(
				t.Commands().find( c => c.operation === EPhysOpType.SpawnBody ),
			)
				.toMatchObject( { shape: Shapes.Box( 2, 5, 3 ) } );
		},
	);

	it( "rejects incomplete point triples before allocating an entity", () => {
		const t = MakeEngine();
		expect(
			() => t.world.Spawn(
				Ent(
					"Bad",
					[
						Comp(
							StaticBody,
							{ Shape: Shapes.ConvexHull( [1, 2] ) },
						),
					],
				),
			),
		).toThrow( "packed XYZ" );
		expect( t.world.Count ).toBe( 0 );
	} );

	it(
		"moves native trigger and kinematic poses without a legacy facade",
		() => {
			const t = MakeEngine();
			const trigger = t.world.Spawn(
				Ent(
					"Trigger",
					[Comp( TriggerArea, { BuildAsStatic: false } )],
				),
			);
			const platform = t.world.Spawn(
				Ent( "Platform", [Comp( KinematicBody )] ),
			);
			t.world.FlushLifecycle();t.Commands();
			trigger.Transform.Teleport( new FVec3( 2, 3, 5 ) );
			platform.Transform.Teleport( new FVec3( 7, 11, 13 ) );
			trigger.RequireComponent( TriggerArea ).OnPhysicsUpdate();
			platform.RequireComponent( KinematicBody ).OnPhysicsUpdate();
			const commands = t.Commands();
			expect( commands.find( c => c.operation === EPhysOpType.SetPose ) )
				.toMatchObject( { transform: [2, 5, -3, 0, 0, 0, 1] } );
			expect(
				commands.find(
					c => c.operation === EPhysOpType.SetKinematicTarget,
				),
			).toMatchObject( { transform: [7, 13, -11, 0, 0, 0, 1] } );
		},
	);
} );
