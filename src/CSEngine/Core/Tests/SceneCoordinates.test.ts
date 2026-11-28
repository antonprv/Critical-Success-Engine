// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import {
	Comp,
	Ent,
	type FSceneManifest,
} from "../Source/Engine/Core/EntityManifest";
import { Component } from "../Source/Engine/Core/Component";
import {
	PrepareComponentCoordinates,
} from "../Source/Engine/Core/ComponentCoordinates";
import { Hazard } from "../Source/Engine/Gameplay/Recipes";
import { PlatformMover } from "../Source/Engine/Gameplay/Scripts";
import { CInitialVelocity } from "../Source/Examples/ComponentExamples";
import {
	FallRespawn,
} from "../../../Templates/CoinHunt/Source/Scripts/CoinHunt";
import { StaticBody } from "../Source/Engine/Components/Physics/PhysicsBodies";
import { MeshRenderer } from "../Source/Engine/Components/MeshRenderer";
import { ERendMesh, EPhysShape } from "../Source/Workers/Common/CommonEnums";
import { Shapes } from "../Source/Engine/Core/Shapes";
import { FQuat } from "../Source/Engine/Math/Quat";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import { LegacyToBlenderRotation } from "../Source/Engine/Math/WorldBasis";
import {
	ReadSceneGravity,
	ToRuntimeScene,
} from "../Source/Engine/Scenes/SceneCoordinates";
import { CSEntityPool } from "../Source/Engine/Core/EntityPool";
import {
	BuildSceneIndex,
	CreateWorldCatalog,
} from "../../Modules/Engine/WorldData/Source/Index.ts";
import {
	WorldRuntime,
} from "../../Modules/Engine/WorldRuntime/Source/Index.ts";
import {
	CreateWorldEntityActivator,
} from "../../Modules/Engine/WorldRuntime/Source/EntityAdapter.ts";
import { MakeWorld } from "./helpers";

const Scene = ( props: Partial<FSceneManifest> = {} ): FSceneManifest => ( {
	id: "scene", name: "Scene", description: "", entities: [], ...props,
} );

function Close( actual: readonly number[], expected: readonly number[] ): void {
	actual.forEach( ( v, i ) => expect( v ).toBeCloseTo( expected[i]!, 6 ) );
}

describe( "Versioned scene placement", () => {
	it( "preserves explicit native mesh and collider in a legacy scene", () => {
		const mesh = { shape: ERendMesh.Triangles as const,
			vertices: [0, 0, 0, -4, 0, -2, 0, 6, -4] };
		const shape = { shape: EPhysShape.TriangleMesh as const,
			vertices: [0, 0, 0, 2, 0, 1, 0, 2, 2],
			scale: [-2, 3, -2] as [number, number, number] };
		const source = Scene( { coordinateVersion: 1, entities: [Ent(
			"Mixed", [Comp(
				MeshRenderer, { Mesh: mesh }, { coordinateVersion: 2 },
			),
			Comp( StaticBody, { Shape: shape }, { coordinateVersion: 2 } )],
			{ coordinateVersion: 2, position: [1, 0, 2], scale: [2, 3, 5] },
		)] } );
		const before = JSON.stringify( source );
		const ready = ToRuntimeScene( source );
		expect( ready.entities[0] ).toMatchObject( { position: [1, 0, 2],
			scale: [2, 3, 5],
			components: [{ coordinateVersion: 2, props: { Mesh: mesh } },
				{ coordinateVersion: 2, props: { Shape: shape } }] } );
		expect( ready.entities[0]!.scale ).not.toBe( source.entities[0]!.scale );
		expect( ToRuntimeScene( ready ) ).toEqual( ready );
		expect( JSON.stringify( source ) ).toBe( before );
	} );
	it(
		"prepares native poses while preserving old fields, references and "
			+ "authored source",
		() => {
			const rotation = FQuat.FromLegacyYawPitch( 0.7, 0.3 ).ToTuple();
			const source = Scene( { gravity: [1, 2, 3], entities: [
				Ent(
					"Body",
					[Comp( StaticBody, { Shape: Shapes.Box( 2, 3, 5 ) } )],
					{
						position: [7, 11, 13], rotation, localEntityId: "body",
						tags: ["floor"],
					},
				),
			] } );
			const before = JSON.stringify( source );
			const ready = ToRuntimeScene( source );
			expect( ready.entities[0] ).toMatchObject( {
				coordinateVersion: 2, position: [7, -13, 11],
				localEntityId: "body",
				tags: ["floor"],
			} );
			Close(
				ready.entities[0]!.rotation!,
				LegacyToBlenderRotation( rotation ),
			);
			expect( ready.entities[0]!.components[0]!.props!["Shape"] )
				.toEqual( Shapes.Box( 2, 5, 3 ) );
			expect( ReadSceneGravity( source ) ).toEqual( [1, -3, 2] );
			expect( ToRuntimeScene( ready ) ).toEqual( ready );
			expect( JSON.stringify( source ) ).toBe( before );
		},
	);

	it(
		"keeps version-2 component shapes and poses "
			+ "native",
		() => {
			const source = Scene(
				{ coordinateVersion: 2, gravity: [1, 2, -3], entities: [
					Ent(
						"Body",
						[Comp( StaticBody, { Shape: Shapes.Box( 2, 3, 5 ) } )],
						{
							position: [7, 11, 13],
							rotation: FQuat.FromYawPitch( 0.7, 0.3 ).ToTuple(),
						},
					),
				] },
			);
			const before = JSON.stringify( source );
			const ready = ToRuntimeScene( source );
			expect( ready.entities[0]!.position ).toEqual( [7, 11, 13] );
			expect( ready.entities[0]!.components[0]!.props!["Shape"] )
				.toEqual( Shapes.Box( 2, 3, 5 ) );
			expect( ToRuntimeScene( ready ) ).toEqual( ready );
			expect( ReadSceneGravity( ready ) ).toEqual( [1, 2, -3] );
			expect( JSON.stringify( source ) ).toBe( before );
		},
	);

	it(
		"supports pose-only overrides and stable JSON round-trips of data "
			+ "fields",
		() => {
			const source = Scene(
				{ coordinateVersion: 2, gravity: [1, 2, 3], entities: [
					Ent(
						"Old pose",
						[],
						{ coordinateVersion: 1, position: [2, 3, 5] },
					),
					Ent( "New pose", [], { position: [7, 11, 13] } ),
				] },
			);
			const ready = ToRuntimeScene( source );
			const reopened = JSON.parse(
				JSON.stringify( ready ),
			) as FSceneManifest;
			expect( ToRuntimeScene( reopened ) ).toEqual( ready );
			expect( reopened.entities.map( e => e.position ) )
				.toEqual( [[2, -5, 3], [7, 11, 13]] );
			expect( ReadSceneGravity( reopened ) ).toEqual( [1, 2, 3] );
		},
	);

	it(
		"spawns omitted poses in Blender axes and keeps explicit version 1 "
			+ "legacy",
		() => {
			const { world } = MakeWorld();
			const omitted = world.Spawn(
				Ent( "Omitted", [], { position: [2, 3, 5] } ),
			);
			const legacy = world.Spawn(
				Ent(
					"Legacy",
					[],
					{ coordinateVersion: 1, position: [2, 3, 5] },
				),
			);
			const native = world.Spawn(
				Ent(
					"Native",
					[],
					{ coordinateVersion: 2, position: [2, 3, 5] },
				),
			);
			expect( omitted.Transform.Position.ToTuple() ).toEqual( [2, 3, 5] );
			expect( legacy.Transform.Position.ToTuple() ).toEqual( [2, -5, 3] );
			expect( native.Transform.Position.ToTuple() ).toEqual( [2, 3, 5] );
			const forward = world.Spawn(
				Ent( "Forward", [], { position: [0, 1, 0] } ),
			);
			const up = world.Spawn(
				Ent(
					"Up",
					[],
					{ coordinateVersion: 1, position: [0, 1, 0] },
				),
			);
			expect( forward.Transform.Position.ToTuple() ).toEqual( [0, 1, 0] );
			expect( forward.LegacyTransform.Position.ToTuple() )
				.toEqual( [0, 0, -1] );
			expect( up.Transform.Position.ToTuple() ).toEqual( [0, 0, 1] );
			expect( up.LegacyTransform.Position.ToTuple() )
				.toEqual( [0, 1, 0] );
			const pool = new CSEntityPool(
				world,
				() => Ent( "Spin", [], { rotation: [0, 1, 0, 0] } ),
			);
			const spun = pool.Acquire( new FVec3( 0, 0, 0 ) );
			expect( spun.Transform.Rotation.ToTuple() ).toEqual( [0, 1, 0, 0] );
			const oldPool = new CSEntityPool(
				world,
				() => Ent( "OldSpin", [], {
					coordinateVersion: 1, rotation: [0, 1, 0, 0],
				} ),
			);
			const oldSpin = oldPool.Acquire( new FVec3( 0, 0, 0 ) );
			expect( oldSpin.Transform.Rotation.ToTuple() )
				.toEqual( [0, 0, 1, 0] );
			const count = world.Count;
			expect(
				() => world.Spawn(
					{ ...Ent( "Bad", [] ), coordinateVersion: 9 } as never,
				),
			).toThrow( "Entity \"Bad\"" );
			expect( world.Count ).toBe( count );
		},
	);

	it( "returns a copy of authored native gravity", () => {
		const scene = Scene( { coordinateVersion: 2, gravity: [1, 2, -3] } );
		const gravity = ReadSceneGravity( scene );

		expect( gravity ).toEqual( scene.gravity );
		expect( gravity ).not.toBe( scene.gravity );
	} );

	it(
		"uses native default gravity in both scene versions and rejects "
			+ "unknown versions",
		() => {
			for ( const coordinateVersion of [undefined, 1, 2] as const ) {
				expect( ReadSceneGravity( Scene( coordinateVersion === undefined
					? {} : { coordinateVersion } ) ) )
					.toEqual( [0, 0, -20] );
			}
			expect(
				() => ToRuntimeScene(
					Scene( { coordinateVersion: 9 } as never ),
				),
			).toThrow( "unsupported coordinate version" );
			expect(
				() => ToRuntimeScene(
					Scene(
						{
							entities: [
								{
									...Ent( "Bad", [] ),
									coordinateVersion: 9,
								} as never,
							],
						},
					),
				),
			).toThrow( "Entity \"Bad\"" );
		},
	);

	it.each( [1, 2] as const )(
		"composes catalog placement version %i with native prepared entity "
			+ "poses",
		async ( coordinateVersion ) => {
			const { world } = MakeWorld();
			const localPosition = new FVec3( 2, 3, 5 );
			const localRotation = FQuat.FromYawPitch( 0.3, -0.2 );
			const parentPosition = new FVec3( 7, 11, 13 );
			const parentRotation = FQuat.FromYawPitch( 0.7, 0.4 );
			const scene = Scene(
				{ coordinateVersion: 2, entities: [Ent( "Door", [], {
					position: localPosition.ToTuple(),
					rotation: localRotation.ToTuple(), localEntityId: "door",
				} )] },
			);
			const catalog = CreateWorldCatalog(
				{
					coordinateVersion,
					worlds: [],
					scenes: [BuildSceneIndex( scene )],
					levels: [{
						version: 2, id: "level",
						instances: [{
							id: "instance",
							sceneId: scene.id,
							position: parentPosition.ToTuple(),
							rotation: parentRotation.ToTuple(),
						}],
					}],
				},
			);
			const runtime = new WorldRuntime(
				catalog,
				CreateWorldEntityActivator( world, () => scene ),
			);
			const active = await runtime.load(
				{ locationId: "level", instanceId: "instance" },
			);
			const entity = active.find( "door" )!;
			Close(
				entity.Transform.Position.ToTuple(),
				parentRotation.Rotate( localPosition ).Add( parentPosition )
					.ToTuple(),
			);
			Close(
				entity.Transform.Rotation.ToTuple(),
				parentRotation.Mul( localRotation ).ToTuple(),
			);
			await runtime.unload(
				{ locationId: "level", instanceId: "instance" },
			);
			expect( world.Count ).toBe( 0 );
		},
	);
} );


describe( "Versioned component properties", () => {
	it(
		"converts old respawn/velocity fields once, without changing the "
			+ "source",
		() => {
			const source = Scene( { entities: [Ent( "Actor", [
				Comp( Hazard, { SpawnPoint: [2, 3, 5] } ),
				Comp( FallRespawn, { SpawnPoint: [7, 11, 13], KillY: -9 } ),
				Comp( CInitialVelocity, { Velocity: [17, 19, 23] } ),
			], { coordinateVersion: 2 } )] } );
			const before = JSON.stringify( source );
			const ready = ToRuntimeScene( source );
			const components = ready.entities[0]!.components;

			expect( components.map( c => c.coordinateVersion ) )
				.toEqual( [2, 2, 2] );
			expect( components.map( c => c.props ) ).toEqual( [
				{ SpawnPoint: [2, -5, 3] },
				{ SpawnPoint: [7, -13, 11], KillY: -9 },
				{ Velocity: [17, -23, 19] },
			] );
			expect( ToRuntimeScene( ready ) ).toEqual( ready );
			const { world } = MakeWorld();
			const actor = world.Spawn( ready.entities[0]! );
			expect( actor.RequireComponent( Hazard ).SpawnPoint )
				.toEqual( [2, -5, 3] );
			expect( actor.RequireComponent( FallRespawn ).KillZ ).toBe( -9 );
			expect( actor.RequireComponent( CInitialVelocity ).Velocity )
				.toEqual( [17, -23, 19] );
			expect( JSON.stringify( source ) ).toBe( before );
		},
	);

	it(
		"inherits scene properties independently of pose and supports explicit "
			+ "overrides",
		() => {
			const source = Scene(
				{ coordinateVersion: 2, entities: [Ent( "Actor", [
					Comp( Hazard, { SpawnPoint: [2, 3, 5] } ),
					Comp(
						CInitialVelocity,
						{ Velocity: [7, 11, 13] },
						{ coordinateVersion: 1 },
					),
				], { coordinateVersion: 1, position: [17, 19, 23] } )] },
			);
			const ready = ToRuntimeScene( source );
			expect( ready.entities[0]!.position ).toEqual( [17, -23, 19] );
			expect( ready.entities[0]!.components.map( c => c.props ) )
				.toEqual( [
					{ SpawnPoint: [2, 3, 5] }, { Velocity: [7, -13, 11] },
				] );
			expect( ToRuntimeScene( ready ) ).toEqual( ready );
		},
	);

	it(
		"preserves property markers across JSON and direct native/legacy "
			+ "spawns",
		() => {
			const { world } = MakeWorld();

			for ( const coordinateVersion of [1, 2] as const ) {
				const props = JSON.parse(
					JSON.stringify(
						{ coordinateVersion, props: { SpawnPoint: [2, 3, 5] } },
					),
				);
				const component = { type: Hazard, ...props };
				const actor = world.Spawn(
					Ent( "Actor", [component], { coordinateVersion: 2 } ),
				);
				expect( actor.RequireComponent( Hazard ).SpawnPoint ).toEqual(
					coordinateVersion === 1 ? [2, -5, 3] : [2, 3, 5],
				);
			}
			const defaults = world.Spawn(
				Ent( "Defaults", [
					Comp( Hazard, { Enabled: true } ),
					Comp( FallRespawn ),
					Comp( PlatformMover, { Distance: 3 } ),
					Comp( CInitialVelocity, { Enabled: false } ),
				] ),
			);
			expect( defaults.RequireComponent( Hazard ).SpawnPoint )
				.toEqual( [0, -8, 1.2] );
			expect( defaults.RequireComponent( FallRespawn ).SpawnPoint )
				.toEqual( [0, -8, 1.2] );
			const mover = defaults.RequireComponent( PlatformMover );
			expect( mover.Axis ).toEqual( [0, 0, 1] );
			expect( mover.Distance ).toBe( 3 );
			const velocity = defaults.RequireComponent( CInitialVelocity );
			expect( velocity.Velocity ).toEqual( [0, 0, 0] );
			expect( velocity.Enabled ).toBe( false );
		},
	);

	it(
		"preserves unported properties and native adapters and "
			+ "validates before allocation",
		() => {
			class Custom extends Component {
			}
			const custom = PrepareComponentCoordinates(
				{ type: Custom, props: { Offset: [2, 3, 5] } },
				2,
			);
			expect( PrepareComponentCoordinates( custom ) ).toEqual( custom );
			class LegacyAdapter extends Component {
				public static ToLegacySceneProps(
					props: Readonly<Record<string, unknown>>,
				): Record<string, unknown> {
					return { ...props, Adapter: this.name };
				}
			}
			const authored = {
				type: LegacyAdapter,
				props: { Offset: [2, 3, 5] },
			};
			const adapted = PrepareComponentCoordinates( authored, 2 );
			expect( adapted.coordinateVersion ).toBe( 1 );
			expect( adapted.props )
				.toEqual( { Offset: [2, 3, 5], Adapter: "LegacyAdapter" } );
			expect( authored.props ).toEqual( { Offset: [2, 3, 5] } );
			expect( PrepareComponentCoordinates( adapted, 2 ) )
				.toEqual( adapted );
			const legacy = PrepareComponentCoordinates(
				Comp( StaticBody, { Shape: Shapes.Box( 2, 3, 5 ) } ),
				2,
			);
			expect( legacy.coordinateVersion ).toBe( 2 );
			expect( legacy.props!["Shape"] ).toEqual( Shapes.Box( 2, 3, 5 ) );
			expect( PrepareComponentCoordinates( legacy, 2 ) )
				.toEqual( legacy );
			const { world } = MakeWorld();
			expect(
				() => world.Spawn(
					Ent(
						"Bad",
						[{ type: Hazard, coordinateVersion: 9 } as never],
					),
				),
			).toThrow( "unsupported coordinate version" );
			expect( world.Count ).toBe( 0 );
		},
	);
} );
