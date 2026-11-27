/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import {
	AnimationClip, BatchedMesh, Bone, BoxGeometry, BufferAttribute, BufferGeometry, Float32BufferAttribute, Group, InstancedMesh, LOD, Mesh,
	MeshStandardNodeMaterial, Skeleton, SkinnedMesh, Texture, Uint16BufferAttribute, Vector3, VectorKeyframeTrack, type CompressedTexture,
} from "three/webgpu";
import { CsModels, CsRenderer, CsScene, type CsModel, type Loaders, type RendererLike } from "../Source/Index";
import { CpuMorph } from "../Source/WebGL1/CpuMorph";

const Pose = [ 0, 0, 0, 0, 0, 0, 1 ] as const;

it( "reports unavailable bounds and keeps authored lightmap UVs on triangles", () => {
	const scene = new CsScene();

	try {
		expect( scene.LocalBounds( 1 ) ).toBeNull();
		scene.SpawnModel( 1, { Root: new Group(), Animations: [] }, Pose );
		expect( scene.LocalBounds( 1 ) ).toBeNull();
		const uvs = [0, 0, 1, 0, 0, 1];
		scene.Spawn( 2, { Kind: "Triangles", Vertices: [0, 0, 0, 2, 0, 0, 0, 4, 0], LightmapUvs: uvs }, Pose );
		const mesh = scene.Scene.children.find( ( child ): child is Mesh => child instanceof Mesh );
		expect( [...mesh!.geometry.getAttribute( "uv1" ).array] ).toEqual( uvs );
		expect( scene.LocalBounds( 2 ) ).toEqual( { Center: [1, 2, 0], Size: [2, 4, 0] } );
		scene.SetPose( 2, [Number.NaN, 0, 0, 0, 0, 0, 1] );
		expect( scene.LocalBounds( 2 ) ).toBeNull();
	} finally {
		scene.Clear();
	}
} );

/** A model: a box that moves in its animation, and has a morph target. */
function Model(): CsModel {
	const geometry = new BoxGeometry();

	geometry.morphAttributes.position = [ new Float32BufferAttribute( new Float32Array( geometry.getAttribute( "position" ).count * 3 ).fill( 1 ), 3 ) ];
	geometry.morphTargetsRelative = true;
	const box = new Mesh( geometry, new MeshStandardNodeMaterial() );
	const root = new Group();

	box.name = "Box";
	box.updateMorphTargets();
	box.morphTargetDictionary = { Grow: 0 };
	root.add( box );
	return { Root: root, Animations: [ new AnimationClip( "Move", 1, [ new VectorKeyframeTrack( "Box.position", [ 0, 1 ], [ 0, 0, 0, 2, 0, 0 ] ) ] ) ] };
}

describe( "the loaders", () => {
	it( "load glTF models, Draco geometry and KTX2 textures, and let their workers go", async () => {
		const scene = new Group();
		const loaders = {
			Gltf: { loadAsync: vi.fn( async () => ( { scene, animations: [] } ) ) },
			Draco: { loadAsync: vi.fn( async () => new BufferGeometry() ), dispose: vi.fn() },
			Ktx2: { loadAsync: vi.fn( async () => new Texture() as unknown as CompressedTexture ), parse: vi.fn(), dispose: vi.fn() },
		} satisfies Loaders;
		const models = await CsModels.Create( {} as CsRenderer, { Decoders: "/" }, () => loaders );

		expect( await models.Load( "a.glb" ) ).toEqual( { Root: scene, Animations: [] } );
		expect( await models.Geometry( "b.drc" ) ).toBeInstanceOf( BufferGeometry );
		expect( await models.Texture( "c.ktx2" ) ).toBeInstanceOf( Texture );
		expect( models.Ktx2Decoder ).toBe( loaders.Ktx2 );
		expect( [ loaders.Gltf.loadAsync.mock.calls[0], loaders.Draco.loadAsync.mock.calls[0], loaders.Ktx2.loadAsync.mock.calls[0] ] ).toEqual( [ [ "a.glb" ], [ "b.drc" ], [ "c.ktx2" ] ] );
		models.Dispose();
		expect( [ loaders.Draco.dispose, loaders.Ktx2.dispose ].map( ( f ) => f.mock.calls.length ) ).toEqual( [ 1, 1 ] );
	} );

	it( "are three.js's, with the decoders where they are served; plain RGBA from Basis on WebGL1", async () => {
		const Of = async ( backend: string ) => ( await CsModels.Create(
			{ Backend: backend, Three: { isWebGPURenderer: true, hasFeature: () => true } } as unknown as CsRenderer,
			{ Decoders: "/libs/" },
		) as unknown as { _loaders: Record<string, Record<string, unknown>>; } )._loaders;
		const loaders = await Of( "WebGL2" );

		expect( [ ( loaders["Draco"]!["decoderPaths"] as { wasm: string; } ).wasm, loaders["Ktx2"]!["transcoderPath"] ] ).toEqual( [ "/libs/draco/draco_decoder.wasm", "/libs/basis/" ] );
		expect( [ loaders["Gltf"]!["dracoLoader"], loaders["Gltf"]!["ktx2Loader"] ] ).toEqual( [ loaders["Draco"], loaders["Ktx2"] ] );
		expect( loaders["Gltf"]!["meshoptDecoder"] ).toBeDefined();
		expect( Object.values( loaders["Ktx2"]!["workerConfig"] as object ) ).toContain( true );
		// no path given: three.js's own decoders, next to its loaders
		const own = ( ( await CsModels.Create( { Backend: "WebGL2", Three: { isWebGPURenderer: true, hasFeature: () => false } } as unknown as CsRenderer ) ) as unknown as { _loaders: Record<string, Record<string, { wasm: string; }>>; } )._loaders;

		expect( own["Draco"]!["decoderPaths"]!.wasm ).toMatch( /libs\/draco\/draco_decoder\.wasm$/ );
		expect( Object.values( ( await Of( "WebGL1" ) )["Ktx2"]!["workerConfig"] as object ).every( ( v ) => v === false ) ).toBe( true );
	} );
} );

describe( "models in the scene", () => {
	it( "keeps skeleton poses independent under rotated model placements", () => {
		const geometry = new BufferGeometry();

		geometry.setAttribute( "position", new Float32BufferAttribute( [ 0, 1, 0 ], 3 ) );
		geometry.setAttribute( "skinIndex", new Uint16BufferAttribute( [ 0, 0, 0, 0 ], 4 ) );
		geometry.setAttribute( "skinWeight", new Float32BufferAttribute( [ 1, 0, 0, 0 ], 4 ) );
		const bone = new Bone();

		bone.name = "Joint";
		const mesh = new SkinnedMesh( geometry, new MeshStandardNodeMaterial() );

		mesh.add( bone );
		mesh.bind( new Skeleton( [ bone ] ) );
		const root = new Group();

		root.add( mesh );
		const model: CsModel = { Root: root, Animations: [ new AnimationClip( "Move", 1, [ new VectorKeyframeTrack( "Joint.position", [ 0, 1 ], [ 0, 0, 0, 1, 2, 3 ] ) ] ) ] };
		const scene = new CsScene();
		const half = Math.SQRT1_2;

		scene.SpawnModel( 1, model, [ 2, 3, 4, 0, 0, half, half ] );
		const first = scene.Scene.children.at( -1 )!;

		scene.SpawnModel( 2, model, [ -2, 3, 4, 0, 0, half, half ] );
		const second = scene.Scene.children.at( -1 )!;
		const vertex = ( entity: typeof first ): number[] => {
			entity.updateMatrixWorld( true );
			const skin = entity.children[0] as SkinnedMesh;

			return skin.localToWorld( skin.getVertexPosition( 0, new Vector3() ) ).toArray();
		};

		scene.Animate( 1, "Move", 0.75 );
		scene.Animate( 2, "Move", 0.25 );
		expect( scene.LocalBounds( 1 )?.Center ).toEqual( [ expect.closeTo( 0.75 ), expect.closeTo( 2.5 ), expect.closeTo( 2.25 ) ] );
		expect( scene.LocalBounds( 2 )?.Center ).toEqual( [ expect.closeTo( 0.25 ), expect.closeTo( 1.5 ), expect.closeTo( 0.75 ) ] );
		expect( vertex( first ) ).toEqual( [ expect.closeTo( -0.5 ), expect.closeTo( 3.75 ), expect.closeTo( 6.25 ) ] );
		expect( vertex( second ) ).toEqual( [ expect.closeTo( -3.5 ), expect.closeTo( 3.25 ), expect.closeTo( 4.75 ) ] );
		scene.Animate( 1, "Move", 0.5 );
		expect( vertex( second ) ).toEqual( [ expect.closeTo( -3.5 ), expect.closeTo( 3.25 ), expect.closeTo( 4.75 ) ] );
	} );

	it( "keeps authored per-axis scale across pose updates", () => {
		const scene = new CsScene();
		const model = Model();

		scene.SpawnModel( 1, model, Pose, [2, 4, 3] );
		scene.SetPose( 1, [1, 2, 3, 0, 0, 0, 1] );
		expect( scene.Scene.children.at( -1 )!.scale.toArray() )
			.toEqual( [2, 4, 3] );
		scene.SetModelScale( 99, [5, 6, 7] );
		scene.SetModelScale( 1, [5, 6, 7] );
		expect( scene.Scene.children.at( -1 )!.scale.toArray() ).toEqual( [5, 6, 7] );
		expect( model.Root.scale.toArray() ).toEqual( [1, 1, 1] );
	} );

	it( "a copy of their own: posed, animated, morphed, in the sun's shadows", () => {
		const scene = new CsScene();
		const model = Model();

		scene.SpawnModel( 1, model, [ 1, 2, 3, 0, 0, 0, 1 ], 2 );
		const root = scene.Scene.children.at( -1 )!;
		const box = root.children[0] as Mesh;

		expect( [ root === model.Root, box.geometry === ( model.Root.children[0] as Mesh ).geometry ] ).toEqual( [ false, true ] );
		expect( [ root.position.toArray(), root.scale.x, box.castShadow, root.castShadow, scene.Ready( 1 ) ] ).toEqual( [ [ 1, 2, 3 ], 2, true, false, true ] );
		scene.Animate( 1, "Move", 0.5 );
		expect( box.position.x ).toBeCloseTo( 1 );
		scene.Animate( 1, "Move", 1, false );
		expect( box.position.x ).toBeCloseTo( 2 );
		scene.Animate( 1, "Move", 0.25, false );
		expect( box.position.x ).toBeCloseTo( 0.5 );
		scene.Animate( 1, "Move", 1 );
		expect( box.position.x ).toBeCloseTo( 0 );
		scene.Animate( 1, "Jump", 0.5 );
		scene.Animate( 99, "Move", 0.5 );
		scene.SetMorph( 1, "Grow", 0.75 );
		scene.SetMorph( 1, "Shrink", 1 );
		scene.SetMorph( 99, "Grow", 1 );
		expect( box.morphTargetInfluences ).toEqual( [ 0.75 ] );
		scene.Remove( 1 );
		expect( [ scene.Has( 1 ), scene.Scene.children.includes( root ) ] ).toEqual( [ false, false ] );
	} );

	it( "a texture on an entity's material", () => {
		const scene = new CsScene();
		const texture = new Texture();

		scene.Spawn( 1, { Kind: "Box", Size: [ 1, 1, 1 ] }, Pose, [ 1, 1, 1 ], "Standard" );
		const material = ( scene.Scene.children.at( -1 ) as Mesh ).material as MeshStandardNodeMaterial;
		const version = material.version;

		scene.SetTexture( 1, texture );
		scene.SetTexture( 99, texture );
		expect( [ material.map, material.version > version ] ).toEqual( [ texture, true ] );
		scene.SetTexture( 1, null );
		expect( material.map ).toBeNull();
	} );

	it( "a geometry given is shared: drawn, never disposed", () => {
		const scene = new CsScene();
		const geometry = new BoxGeometry();
		const dispose = vi.spyOn( geometry, "dispose" );

		scene.Spawn( 1, { Kind: "Geometry", Geometry: geometry }, Pose );
		expect( ( scene.Scene.children.at( -1 ) as Mesh ).geometry ).toBe( geometry );
		scene.Remove( 1 );
		expect( dispose ).not.toHaveBeenCalled();
	} );
} );

describe( "many of a kind", () => {
	it( "instances: one shape and colour, a pose each", () => {
		const scene = new CsScene();

		scene.SpawnInstances( 1, { Kind: "Box", Size: [ 1, 1, 1 ] }, [ [ 1, 0, 0, 0, 0, 0, 1 ], [ 2, 0, 0, 0, 0, 0, 1 ] ], [ 1, 0, 0 ] );
		scene.SpawnInstances( 2, { Kind: "Sphere", Diameter: 1 }, [ Pose ], undefined, "Basic" );
		const [ boxes, spheres ] = scene.Scene.children.filter( ( c ) => c instanceof InstancedMesh ) as InstancedMesh[];
		const matrix = boxes!.instanceMatrix.array;

		expect( [ boxes!.count, matrix[12], matrix[28], boxes!.castShadow, spheres!.castShadow ] ).toEqual( [ 2, 1, 2, true, false ] );
		scene.SetColor( 1, [ 0, 1, 0 ] );
		expect( ( boxes!.material as MeshStandardNodeMaterial ).color.g ).toBe( 1 );
		scene.Clear();
		expect( scene.Count ).toBe( 0 );
	} );

	it( "a batch: shapes of any kind and colour, one BatchedMesh", () => {
		const scene = new CsScene();
		const shared = new BoxGeometry();

		scene.SpawnBatch( 1, [
			{ Shape: { Kind: "Box", Size: [ 1, 1, 1 ] }, Pose, Color: [ 1, 0, 0 ] },
			{ Shape: { Kind: "Geometry", Geometry: shared }, Pose: [ 2, 0, 0, 0, 0, 0, 1 ], Color: [ 0, 1, 0 ] },
		] );
		scene.SpawnBatch( 2, [ { Shape: { Kind: "Sphere", Diameter: 1 }, Pose, Color: [ 1, 1, 1 ] } ], "Basic" );
		// geometries without an index
		scene.SpawnBatch( 3, [ { Shape: { Kind: "Geometry", Geometry: new BoxGeometry().toNonIndexed() }, Pose, Color: [ 1, 1, 1 ] } ] );
		const [ batch, unlit ] = scene.Scene.children.filter( ( c ) => c instanceof BatchedMesh ) as BatchedMesh[];

		expect( [ batch!.instanceCount, batch!.castShadow, unlit!.castShadow ] ).toEqual( [ 2, true, false ] );
		expect( shared.getAttribute( "position" ) ).toBeDefined();
		const dispose = vi.spyOn( batch!, "dispose" );

		scene.Remove( 1 );
		expect( dispose ).toHaveBeenCalled();
	} );

	it( "a batch merged into one mesh, coloured by vertex (WebGL1)", () => {
		const scene = new CsScene( { Batches: "Merged" } );
		const unindexed = new BoxGeometry().toNonIndexed();

		unindexed.setAttribute( "uv1", new Float32BufferAttribute( new Float32Array( unindexed.getAttribute( "position" ).count * 2 ), 2 ) );
		scene.SpawnBatch( 1, [
			{ Shape: { Kind: "Box", Size: [ 1, 1, 1 ] }, Pose, Color: [ 1, 0, 0 ] },
			{ Shape: { Kind: "Geometry", Geometry: unindexed }, Pose: [ 5, 0, 0, 0, 0, 0, 1 ], Color: [ 0, 0, 1 ] },
		] );
		scene.SpawnBatch( 2, [ { Shape: { Kind: "Box", Size: [ 1, 1, 1 ] }, Pose, Color: [ 1, 1, 1 ] } ], "Basic" );
		const [ merged, unlit ] = scene.Scene.children.filter( ( c ) => c instanceof Mesh ) as Mesh[];
		const geometry = merged!.geometry;
		const color = geometry.getAttribute( "color" );

		expect( Object.keys( geometry.attributes ).sort() ).toEqual( [ "color", "normal", "position" ] );
		expect( [ geometry.index, color.count, color.getX( 0 ), color.getZ( color.count - 1 ) ] ).toEqual( [ null, 72, 1, 1 ] );
		expect( geometry.getAttribute( "position" ).getX( 71 ) ).toBeGreaterThan( 4 );
		expect( [ ( merged!.material as MeshStandardNodeMaterial ).vertexColors, merged!.castShadow, unlit!.castShadow ] ).toEqual( [ true, true, false ] );
		// the geometry given stays as it was
		expect( unindexed.getAttribute( "uv1" ) ).toBeDefined();
	} );

	it( "levels of detail: the nearest first, each with its distance", () => {
		const scene = new CsScene();

		scene.SpawnLod( 1, [
			{ Shape: { Kind: "Sphere", Diameter: 1 }, Distance: 0, Color: [ 1, 0, 0 ] },
			{ Shape: { Kind: "Box", Size: [ 1, 1, 1 ] }, Distance: 10 },
		], [ 0, 1, 0, 0, 0, 0, 1 ] );
		scene.SpawnLod( 2, [ { Shape: { Kind: "Box", Size: [ 1, 1, 1 ] }, Distance: 0 } ], Pose, "Basic" );
		const [ lod, unlit ] = scene.Scene.children.filter( ( c ) => c instanceof LOD ) as LOD[];

		expect( lod!.levels.map( ( level ) => level.distance ) ).toEqual( [ 0, 10 ] );
		expect( [ lod!.position.y, lod!.levels[0]!.object.castShadow, unlit!.levels[0]!.object.castShadow ] ).toEqual( [ 1, true, false ] );
		scene.Remove( 1 );
		expect( scene.Has( 1 ) ).toBe( false );
	} );
} );

describe( "morph targets on the CPU (WebGL1)", () => {
	it( "blended when the weights change, on a geometry of the mesh's own", () => {
		const { Root } = Model();
		const box = Root.children[0] as Mesh;
		const shared = box.geometry;
		const base = shared.getAttribute( "position" ).getX( 0 );

		box.morphTargetInfluences![0] = 0.5;
		CpuMorph( Root );
		const position = box.geometry.getAttribute( "position" ) as BufferAttribute;

		expect( [ box.geometry !== shared, Object.keys( box.geometry.morphAttributes ), position.getX( 0 ) ] ).toEqual( [ true, [], base + 0.5 ] );
		const version = position.version;

		CpuMorph( Root );
		expect( position.version ).toBe( version );
		box.morphTargetInfluences![0] = 0;
		CpuMorph( Root );
		expect( position.getX( 0 ) ).toBe( base );
	} );

	it( "targets as positions (not differences), normals too; quantized data read as floats", () => {
		const geometry = new BufferGeometry();

		geometry.setAttribute( "position", new BufferAttribute( new Int16Array( [ 32767, 0, 0 ] ), 3, true ) );
		geometry.setAttribute( "normal", new Float32BufferAttribute( [ 0, 1, 0 ], 3 ) );
		geometry.morphAttributes.position = [ new Float32BufferAttribute( [ 3, 0, 0 ], 3 ) ];
		geometry.morphAttributes.normal = [ new Float32BufferAttribute( [ 1, 0, 0 ], 3 ) ];
		const mesh = new Mesh( geometry );
		// a mesh with weights and no targets, one with neither
		const bare = new Mesh( new BoxGeometry() );
		const plain = new Mesh( new BoxGeometry() );
		const root = new Group().add( mesh, bare, plain );

		mesh.updateMorphTargets();
		bare.morphTargetInfluences = [ 1 ];
		mesh.morphTargetInfluences![0] = 0.5;
		CpuMorph( root );
		CpuMorph( root );
		expect( mesh.geometry.getAttribute( "position" ).getX( 0 ) ).toBeCloseTo( 2 );
		expect( [ mesh.geometry.getAttribute( "normal" ).getX( 0 ), mesh.geometry.getAttribute( "normal" ).getY( 0 ) ] ).toEqual( [ 0.5, 0.5 ] );
		expect( bare.geometry.morphAttributes ).toEqual( {} );
	} );

	it( "done by the renderer on WebGL1 before a frame", async () => {
		const three = {
			init: vi.fn( async () => undefined ), setPixelRatio: vi.fn(), setSize: vi.fn(), render: vi.fn(),
			compileAsync: vi.fn( async () => undefined ), dispose: vi.fn(), shadowMap: { enabled: false },
			info: { render: { drawCalls: 0, triangles: 0 } }, backend: {},
		} satisfies RendererLike;
		const gl1 = { getExtension: () => null, getSupportedExtensions: () => [] };
		const renderer = await CsRenderer.Create( { getContext: () => gl1 } as unknown as OffscreenCanvas, { Backend: "webgl1", Make: () => three } );
		const scene = new CsScene();

		scene.SpawnModel( 1, Model(), Pose );
		scene.SetMorph( 1, "Grow", 1 );
		renderer.Render( scene );
		expect( ( scene.Scene.children.at( -1 )!.children[0] as Mesh ).geometry.morphAttributes ).toEqual( {} );
		// what the loaders ask what the GPU takes
		expect( renderer.Three ).toBe( three );
	} );
} );
