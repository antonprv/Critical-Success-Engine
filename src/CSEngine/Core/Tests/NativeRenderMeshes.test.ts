// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { Shapes, Meshes, MeshForShape } from "../Source/Engine/Core/Shapes";
import { MeshRenderer } from "../Source/Engine/Components/MeshRenderer";
import { StaticBody } from "../Source/Engine/Components/Physics/PhysicsBodies";
import {
	NativeRenderMesh,
	LegacyRenderMesh,
} from "../Source/Engine/Services/RenderMeshBasis";
import {
	NativePhysicsShape,
} from "../Source/Engine/Services/PhysicsShapeBasis";
import { ToRuntimeScene } from "../Source/Engine/Scenes/SceneCoordinates";
import { ERendOpType, ERendMesh } from "../Source/Workers/Common/CommonEnums";
import type {
	FMeshDescriptor,
} from "../Source/Workers/Protocol/RenderGameLogicProtocol";
import { MakeEngine } from "./engine";

const shapes = [
	Shapes.Box( 2, 3, 5 ),
	Shapes.Sphere( .5 ),
	Shapes.Capsule( .5, 3 ),
	Shapes.Cylinder( .5, 3 ),
	Shapes.ConvexHull( [0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 5] ),
	Shapes.TriangleMesh( [0, 0, 0, 2, 0, 0, 0, 3, 1], [2, 3, 5] ),
];

describe( "Native mesh boundaries", () => {
	it(
		"copies asymmetric geometry and preserves scalar, asset and light "
			+ "fields",
		() => {
			const meshes: FMeshDescriptor[] = [
				Meshes.Box( 2, 3, 5 ),
				Meshes.Triangles( [1, 2, 3, 4, 5, 6, 7, 8, 9] ),
				Meshes.Capsule( .5, 3 ),
				{
					shape: ERendMesh.Gltf,
					rootUrl: "models/",
					sceneFilename: "mesh.glb",
				},
				{
					shape: ERendMesh.Light,
					kind: "Spot",
					intensity: 12,
					range: 7,
					angle: .3,
					penumbra: .5,
				},
			];
			const before = structuredClone( meshes );
			const native = meshes.map( NativeRenderMesh );
			expect( native[0] ).toEqual( Meshes.Box( 2, 5, 3 ) );
			expect( native[1] )
				.toEqual( Meshes.Triangles( [1, -3, 2, 4, -6, 5, 7, -9, 8] ) );
			expect( native.map( LegacyRenderMesh ) ).toEqual( before );
			expect( meshes ).toEqual( before );
		},
	);

	it(
		"distinguishes native and explicit legacy service inputs without "
			+ "mutating either",
		() => {
			const t = MakeEngine();
			const mesh = Meshes.Box( 2, 3, 5 );
			const pose: [
				number,
				number,
				number,
				number,
				number,
				number,
				number,
			] = [
				7,
				11,
				13,
				.1,
				.2,
				.3,
				.9,
			];
			const before = structuredClone( { mesh, pose } );
			t.engine.Render.Spawn( 10, mesh, pose, [.2, .3, .5], 4 );
			t.engine.Render.SpawnLegacy( 11, mesh, pose, [.2, .3, .5], 5 );
			expect( t.ports.render.sent ).toEqual( [
				{
					operation: ERendOpType.SpawnEntity,
					entityId: 10,
					mesh: Meshes.Box( 2, 5, 3 ),
					transform: pose,
					basis: "blender",
					color: [.2, .3, .5],
					slot: 4,
				},
				{
					operation: ERendOpType.SpawnEntity,
					entityId: 11,
					mesh,
					transform: [7, -13, 11, .1, -.3, .2, .9],
					basis: "blender",
					color: [.2, .3, .5],
					slot: 5,
				},
			] );
			expect( { mesh, pose } ).toEqual( before );
		},
	);

	for ( const coordinateVersion of [1, 2] as const ) {
		it(
			`keeps version ${ coordinateVersion } visuals aligned with `
				+ "matching collision shapes",
			() => {
				const authored = coordinateVersion === 1
					? shapes
					: shapes.map( NativePhysicsShape );
				const source = {
					id: "s",
					name: "S",
					description: "",
					coordinateVersion,
					entities: authored.map(
						( shape, i ) => Ent(
							`Body ${ i }`,
							[
								Comp(
									MeshRenderer,
									{
										Mesh: MeshForShape( shape ),
										Color: [.2, .3, .5],
									},
								),
								Comp( StaticBody, { Shape: shape } ),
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
				entities.forEach( ( e, i ) => {
					const shape = e.RequireComponent( StaticBody ).Shape;
					expect( e.RequireComponent( MeshRenderer ).Mesh )
						.toEqual( MeshForShape( shape ) );
					expect( t.ports.render.sent[i] )
						.toMatchObject(
							{
								mesh: MeshForShape( shapes[i]! ),
								transform: [7, 11, 13, 0, 0, 0, 1],
								color: [.2, .3, .5],
								basis: "blender",
							},
						);
					e.Active = false; e.Active = true;
					expect( e.RequireComponent( MeshRenderer ).Mesh )
						.toEqual( MeshForShape( shape ) );
				} );
				expect( JSON.stringify( source ) ).toBe( before );
			},
		);
	}

	it(
		"supports direct native meshes generated from live native body shapes",
		() => {
			const t = MakeEngine();
			const body = t.world.Spawn(
				Ent(
					"Shape",
					[
						Comp(
							StaticBody,
							{ Shape: Shapes.Box( 2, 3, 5 ) },
							{ coordinateVersion: 2 },
						),
					],
				),
			);
			const mesh = MeshForShape(
				body.RequireComponent( StaticBody ).Shape,
			);
			const visual = t.world.Spawn(
				Ent(
					"Visual",
					[
						Comp(
							MeshRenderer,
							{ Mesh: mesh },
							{ coordinateVersion: 2 },
						),
					],
				),
			);
			t.world.FlushLifecycle();
			expect( visual.RequireComponent( MeshRenderer ).Mesh )
				.toEqual( Meshes.Box( 2, 3, 5 ) );
			expect( t.ports.render.sent[0] )
				.toMatchObject( { mesh: Meshes.Box( 2, 5, 3 ) } );
		},
	);

	it( "rejects malformed authored triangles before entity allocation", () => {
		const t = MakeEngine();
		expect(
			() => t.world.Spawn(
				Ent(
					"Bad",
					[
						Comp(
							MeshRenderer,
							{ Mesh: Meshes.Triangles( [1, 2] ) },
						),
					],
				),
			),
		).toThrow( "packed XYZ" );
		expect( t.world.Count ).toBe( 0 );
		expect(
			() => t.engine.Render.Spawn(
				1,
				Meshes.Triangles( [1, 2] ),
				[0, 0, 0, 0, 0, 0, 1],
			),
		).toThrow( "packed XYZ" );
		expect( t.ports.render.sent ).toEqual( [] );
	} );
} );
