import { expect, it, vi } from "vitest";
import { MeshRenderer } from "../Source/Engine/Components/MeshRenderer";
import { CMaterial } from "../Source/Engine/Components/Material";
import { ResolveMapMesh } from "../Source/Engine/Components/MapMeshSelection";
import {
	CKinematicBody, CStaticBody,
} from "../Source/Engine/Components/Physics/PhysicsBodies";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { Meshes, Shapes } from "../Source/Engine/Core/Shapes";
import { IsMapModelPath } from "../Source/Engine/Projects/MapModelPath";
import {
	EPhysOpType, ERenderMsg, ERendMesh, ERendOpType,
} from "../Source/Workers/Common/CommonEnums";
import { MakeEngine } from "./engine";
import { FakePort } from "./Harness";
import { CSRenderService } from "../Source/Engine/Services/RenderService";
import { DispatchGameRenderMessage } from "../Source/Engine/Runtime/GameRenderMessages";
import { ToRuntimeScene } from "../Source/Engine/Scenes/SceneCoordinates";

it( "scales round render and physics primitives consistently", () => {
	const engine = MakeEngine();

	for ( const preset of ["Sphere", "Cylinder", "Capsule"] as const ) {
		engine.world.Spawn( {
			name: preset, scale: [8, 8, 2],
			components: [
				Comp( MeshRenderer, { Preset: preset } ),
				Comp( CStaticBody, { CollisionShape: preset } ),
			],
		} );
	}
	engine.world.FlushLifecycle();
	expect( engine.ports.render.sent ).toEqual( [
		expect.objectContaining( { mesh: Meshes.Sphere( Math.cbrt( 128 ) / 2 ) } ),
		expect.objectContaining( { mesh: Meshes.Cylinder( 4, 2 ) } ),
		expect.objectContaining( { mesh: Meshes.Capsule( 2, 4.01 ) } ),
	] );
	const shapes = engine.Commands()
		.filter( command => command.operation === EPhysOpType.SpawnBody )
		.map( command => command.shape );
	expect( shapes ).toEqual( [
		Shapes.Sphere( Math.cbrt( 128 ) / 2 ), Shapes.Cylinder( 4, 2 ),
		Shapes.Capsule( 2, 4.01 ),
	] );
} );

it.each( [
	{ scale: [2, 3, 4] as [number, number, number], expected: [2, 4, 3] },
	{ scale: [1, 3, 1] as [number, number, number], expected: [1, 1, 3] },
	{ scale: [1, 1, 4] as [number, number, number], expected: [1, 4, 1] },
] )( "sends glTF scale $scale in model-local axes", ( { scale, expected } ) => {
	const engine = MakeEngine();
	engine.world.Spawn( {
		name: "Model", coordinateVersion: 2, scale,
		components: [Comp( MeshRenderer, { Model: "Content/Model.gltf" } )],
	} );
	engine.world.FlushLifecycle();
	expect( engine.ports.render.sent[0] ).toMatchObject( {
		mesh: { shape: ERendMesh.Gltf, scale: expected },
	} );
} );

it( "scales authored triangle meshes and their convex hulls independently", () => {
	const engine = MakeEngine();
	const vertices = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1];
	const scaled = [0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 0, 0, 3, 0, 0, 0, 4];
	engine.world.Spawn( {
		name: "Hull", coordinateVersion: 1, scale: [2, 3, 4],
		components: [
			Comp( CStaticBody, { CollisionMode: "Convex" } ),
			Comp( MeshRenderer, { Mesh: Meshes.Triangles( vertices ) } ),
		],
	} );
	engine.world.FlushLifecycle();
	expect( engine.ports.render.sent[0] ).toMatchObject( {
		mesh: { shape: ERendMesh.Triangles, vertices: scaled },
	} );
	expect( engine.Commands() ).toContainEqual( expect.objectContaining( {
		shape: Shapes.ConvexHull( scaled ),
	} ) );
	expect( vertices[3] ).toBe( 1 );
} );

it( "applies authored legacy scale to both the rendered and physical box", () => {
	const engine = MakeEngine();
	const scene = ToRuntimeScene( {
		id: "scale", name: "Scale", description: "",
		entities: [{
			name: "Box", scale: [2, 3, 4],
			components: [Comp( MeshRenderer, { Preset: "Box" } ), Comp( CStaticBody )],
		}],
	} );
	engine.world.Spawn( scene.entities[0]! );
	engine.world.FlushLifecycle();
	expect( engine.ports.render.sent[0] ).toMatchObject( {
		mesh: { shape: ERendMesh.Box, size: [2, 3, 4] },
	} );
	expect( engine.Commands() ).toContainEqual( expect.objectContaining( {
		shape: Shapes.Box( 2, 3, 4 ),
	} ) );
} );

it( "uses decoded model geometry to prepare both collision modes", async () => {
	const port = new FakePort();
	const render = new CSRenderService(
		port as never, "https://game.test/project/",
	);
	const path = "Content/Models/Tetrahedron.gltf";
	const simple = CStaticBody.PrepareMapProps(
		{ CollisionShape: path }, [], render,
	)!;
	const convex = CKinematicBody.PrepareMapProps(
		{ CollisionMode: "Convex" },
		[Comp( MeshRenderer, { Model: path } )],
		render,
	)!;
	const url = "https://game.test/project/" + path;
	expect( port.sent ).toEqual( [1, 2].map( token => ( {
		operation: ERendOpType.LoadModelCollision, token, url,
	} ) ) );
	const points = [1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0];

	for ( const token of [2, 1] ) {
		DispatchGameRenderMessage(
			{ type: ERenderMsg.ModelCollision, token, result: { points } },
			{ RenderReady: () => expect.unreachable() },
			render,
			{ ReturnFrameBuffer: () => expect.unreachable() },
			{ OnFrameRequest: () => expect.unreachable() },
		);
	}

	const engine = MakeEngine();
	engine.world.Spawn( Ent( "Simple model collider", [
		{ type: CStaticBody, props: await simple },
	] ) );
	engine.world.Spawn( Ent( "Convex model collider", [
		{ type: CKinematicBody, props: await convex },
	] ) );
	engine.world.FlushLifecycle();
	const shapes = engine.Commands()
		.filter( command => command.operation === EPhysOpType.SpawnBody )
		.map( command => command.shape );
	expect( shapes ).toEqual( [
		Shapes.Box( 2, 4, 6 ),
		Shapes.ConvexHull( points ),
	] );
} );

it( "uses simple collision presets and preserves legacy shapes", () => {
	const engine = MakeEngine();
	engine.world.Spawn( Ent( "Preset", [
		Comp( CStaticBody, { CollisionShape: "Sphere" } ),
	] ) );
	engine.world.Spawn( Ent( "Legacy", [
		Comp( CKinematicBody, { Shape: Shapes.Box( 2, 3, 4 ) } ),
	] ) );
	engine.world.FlushLifecycle();
	const shapes = engine.Commands()
		.filter( ( command ) => command.operation === EPhysOpType.SpawnBody )
		.map( ( command ) => command.shape );
	expect( shapes ).toEqual( [Shapes.Sphere( 0.5 ), Shapes.Box( 2, 3, 4 )] );
} );

it( "uses the last renderer by default before renderer lifecycle runs", () => {
	const engine = MakeEngine();
	const vertices = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1];
	engine.world.Spawn( Ent( "Hull", [
		Comp( CKinematicBody, { CollisionMode: "Convex" } ),
		Comp( MeshRenderer, { Preset: "Sphere" } ),
		Comp( MeshRenderer, { Mesh: Meshes.Triangles( vertices ) } ),
	] ) );
	engine.world.Spawn( Ent( "First renderer", [
		Comp( CStaticBody, { CollisionMode: "Convex", CollisionRenderer: 0 } ),
		Comp( MeshRenderer, { Preset: "Sphere" } ),
		Comp( MeshRenderer, { Preset: "Box" } ),
	] ) );
	engine.world.FlushLifecycle();

	const shapes = engine.Commands()
		.filter( ( command ) => command.operation === EPhysOpType.SpawnBody )
		.map( ( command ) => command.shape );
	expect( shapes ).toEqual( [
		Shapes.ConvexHull( vertices ), Shapes.Sphere( 0.5 ),
	] );
} );

it( "spawns the selected mesh and material on the same ECS entity", () => {
	const { world, ports } = MakeEngine();
	const entity = world.Spawn( Ent( "Map prop", [
		Comp( MeshRenderer, { Preset: "Sphere" } ),
		Comp( CMaterial, { Color: [0.3, 0.5, 0.7] } ),
	] ) );
	const mesh = entity.RequireComponent( MeshRenderer );

	world.FlushLifecycle();
	expect( mesh.Mesh ).toEqual( { shape: ERendMesh.Sphere, diameter: 1 } );
	expect( mesh.Color ).toEqual( [0.3, 0.5, 0.7] );
	expect( ports.render.sent[0] ).toMatchObject( {
		operation: ERendOpType.SpawnEntity, color: [0.3, 0.5, 0.7],
	} );

	entity.RequireComponent( CMaterial ).SetColor( [0.2, 0.4, 0.6] );
	expect( mesh.Color ).toEqual( [0.2, 0.4, 0.6] );
	expect( ports.render.sent.at( -1 ) ).toMatchObject( {
		color: [0.2, 0.4, 0.6],
	} );
} );

it( "resolves presets and project glTF paths for both map views", () => {
	expect( ResolveMapMesh( "Box", undefined )?.shape ).toBe( ERendMesh.Box );
	expect( ResolveMapMesh( "Capsule", "" )?.shape ).toBe( ERendMesh.Capsule );
	expect( ResolveMapMesh( "Cylinder", "" )?.shape ).toBe( ERendMesh.Cylinder );
	expect( ResolveMapMesh( "missing", "" ) ).toBeNull();
	expect( ResolveMapMesh( "Box", "Content/Models/Chair.GLTF" ) ).toEqual( {
		shape: ERendMesh.Gltf,
		rootUrl: "Content/Models/",
		sceneFilename: "Chair.GLTF",
	} );
	for ( const path of [
		"content/Chair.gltf", "Content/../Chair.gltf",
		"Content/./Chair.gltf", "Content//Chair.gltf",
		"Content/Chair%20.gltf", "Content/Chair.glb",
	] ) {
		expect( IsMapModelPath( path ), path ).toBe( false );
		expect( ResolveMapMesh( "Box", path ), path ).toBeNull();
	}
	expect( IsMapModelPath( null ) ).toBe( false );
} );

it(
	"keeps the default mesh color and accepts a material without a renderer",
	() => {
		const { world } = MakeEngine();
		const mesh = world.Spawn( Ent( "Prop", [
			Comp( MeshRenderer, { Preset: "Box" } ),
		] ) ).RequireComponent( MeshRenderer );
		const material = world.Spawn( Ent( "Tint", [Comp( CMaterial )] ) )
			.RequireComponent( CMaterial );

		world.FlushLifecycle();
		expect( mesh.Color ).toEqual( [0.75, 0.78, 0.82] );
		material.SetColor( [1, 0, 0] );
		expect( material.Color ).toEqual( [1, 0, 0] );
	},
);

it( "prepares custom glTF renderers and rejects incomplete hull geometry", async () => {
	class CustomRenderer extends MeshRenderer {
	}
	const port = new FakePort();
	const render = new CSRenderService( port as never, "https://game.test/" );
	const path = "Content/Model.gltf";
	const mesh = ResolveMapMesh( "", path )!;
	const props = { CollisionMode: "Convex" };
	const components = [Comp( CustomRenderer, { Mesh: mesh } )];

	expect( CStaticBody.PrepareMapProps(
		{ ...props, CollisionRenderer: "0" }, components, render,
	) ).toBeUndefined();
	expect( CStaticBody.PrepareMapProps(
		{ CollisionShape: "Box" }, [], render,
	) ).toBeUndefined();
	expect( port.sent ).toEqual( [] );

	const pending = CStaticBody.PrepareMapProps( props, components, render );
	expect( pending ).toBeDefined();
	const rejection = expect( pending ).rejects.toThrow( "too few vertices" );
	render.AcknowledgeModelCollision( 1, { points: [0, 0, 0] } );
	await rejection;
} );

it( "uses a box preset as a box collider", () => {
	const engine = MakeEngine();
	engine.world.Spawn( Ent( "Box", [
		Comp( CStaticBody, { CollisionShape: "Box" } ),
	] ) );
	engine.world.FlushLifecycle();
	const shapes = engine.Commands()
		.filter( ( command ) => command.operation === EPhysOpType.SpawnBody )
		.map( ( command ) => command.shape );
	expect( shapes ).toEqual( [Shapes.Box( 1, 1, 1 )] );
} );

it( "rejects invalid authored collision settings before spawning a body", () => {
	const engine = MakeEngine();
	const cases = [
		{ components: [Comp( CStaticBody, { CollisionMode: "Convex" } )],
			error: "Convex collision requires a mesh renderer." },
		{ components: [{ type: CStaticBody, props: { CollisionShape: "Missing" } }],
			error: "Unknown simple collision preset." },
		{ components: [
			Comp( CStaticBody, { CollisionMode: "Convex" } ),
			Comp( MeshRenderer, { Model: "Content/Model.gltf" } ),
		], error: "The selected mesh has no inline collision geometry." },
	];

	for ( const { components, error } of cases ) {
		const entity = engine.world.Spawn( Ent( error, components ) );
		expect( () => entity.GetComponent( CStaticBody )!.Awake() ).toThrow( error );
	}
	expect( engine.Commands().filter(
		( command ) => command.operation === EPhysOpType.SpawnBody,
	) ).toEqual( [] );
} );

it( "expires unanswered collision requests and ignores late replies", async () => {
	vi.useFakeTimers();
	vi.stubGlobal( "location", { href: "https://game.test/project/" } );
	try {
		const port = new FakePort();
		const render = new CSRenderService( port as never );
		const mesh = {
			shape: ERendMesh.Gltf as const,
			rootUrl: "Content/", sceneFilename: "Model.gltf",
		};
		const request = render.LoadModelCollisionPoints( mesh );
		expect( port.sent ).toEqual( [{
			operation: ERendOpType.LoadModelCollision, token: 1,
			url: "https://game.test/project/Content/Model.gltf",
		}] );
		const rejection = expect( request ).rejects.toThrow( "timed out" );
		await vi.advanceTimersByTimeAsync( 30_000 );
		await rejection;
		render.AcknowledgeModelCollision( 1, { points: [1, 2, 3] } );
		expect( vi.getTimerCount() ).toBe( 0 );

		vi.spyOn( port, "postMessage" ).mockImplementationOnce( () => {
			throw new Error( "render channel closed" );
		} );
		await expect( render.LoadModelCollisionPoints( mesh ) ).rejects
			.toThrow( "render channel closed" );
		expect( vi.getTimerCount() ).toBe( 0 );
	} finally {
		vi.unstubAllGlobals();
		vi.useRealTimers();
	}
} );
