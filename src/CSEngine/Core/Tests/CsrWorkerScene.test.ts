/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, describe, expect, it, vi } from "vitest";
import type { RendererLike } from "@cse/render";
import { CsrRegistry, CsrWorkerScene } from "../Source/Modules/CSRender/CsrWorkerScene";
import { Part } from "../Source/Modules/CSRender/RenderPart";
import { AnimationClip, BoxGeometry, DataTexture, Vector3, DoubleSide, FrontSide, Group, InstancedMesh, Mesh, MeshStandardMaterial, ObjectSpaceNormalMap, Texture, type MeshLambertNodeMaterial } from "three/webgpu";
import { CsModels, CsScene, GenerateGlsl1, GpuInstanceFloats, GpuInstanceUpload, type CsModel } from "@cse/render";
import { Logger } from "../Source/Logging/Logger";
import { Trace } from "../Source/Engine/Diagnostics/Trace";
import { RendMesh, RenderMsg } from "../Source/Workers/Common/CommonEnums";
import { PhysicsSnapshotWindow } from "../Source/Workers/Render/PhysicsSnapshotWindow";
import type { PhysicsToRenderMessage } from "../Source/Workers/Protocol/PhysicsRenderProtocol";
afterEach( () => {
	Trace.Stop();
	vi.useRealTimers();
} );

it( "shares the renderer's loader initialization and retries a failure", async () => {
	const { Make } = Three();
	const scene = await CsrWorkerScene.Create( Init(), { Make } );
	const models = {} as CsModels;
	const create = vi.spyOn( CsModels, "Create" )
		.mockRejectedValueOnce( new Error( "loader initialization failed" ) )
		.mockResolvedValueOnce( models );

	try {
		const first = scene.Models();
		expect( scene.Models() ).toBe( first );
		await expect( first ).rejects.toThrow( "loader initialization failed" );
		await expect( scene.Models() ).resolves.toBe( models );
		await expect( scene.Models() ).resolves.toBe( models );
		expect( create ).toHaveBeenCalledTimes( 2 );
	} finally {
		create.mockRestore();
	}
} );

it( "wires optional baked lighting through the worker render part", async () => {
	const surface = new Texture();
	const probes = {
		atlas: new DataTexture(),
		field: { size: [1, 1, 1], band: 1, origin: new Vector3(), spacing: new Vector3( 1, 1, 1 ) },
	};
	const loadSurface = vi.fn().mockResolvedValue( surface );
	const loadProbes = vi.fn().mockResolvedValue( probes );
	vi.stubGlobal( "self", {
		location: { href: "https://example.test/game/render.js" },
		requestAnimationFrame: vi.fn(),
	} );
	vi.resetModules();
	vi.doMock( "virtual:cse/part/BakedLightingRender", () => ( {
		Part: { LoadProbeField: loadProbes, LoadSurface: loadSurface },
	} ) );

	try {
		const { Part: configured } = await import( "../Source/Modules/CSRender/RenderPart" );
		const { Make } = Three();
		const { Scene: scene, Registry: registry } = await configured.Create( Init(), { Make } );
		const models = {} as CsModels;
		vi.spyOn( scene, "Models" ).mockResolvedValue( models );
		const source = {
			manifestUrl: "Content/hall.cselight", path: "hall.ktx2",
			expected: { solver: "raster", quality: "Preview" as const,
				hashes: { geometry: "", materials: "", lights: "", uv: "", settings: "" } },
		};
		const { signal } = new AbortController();
		const url = new URL( "https://example.test/game/Content/hall.cselight" );
		await expect( scene.LoadProbeLighting!( source, signal ) ).resolves.toBe( probes );
		expect( loadProbes ).toHaveBeenCalledExactlyOnceWith( models, url, source.expected, signal );

		try {
			registry.Spawn( 1, {
				shape: RendMesh.Triangles, vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0],
				lightmapUvs: [0, 0, 1, 0, 0, 1], lightmap: source,
			}, [0, 0, 0, 0, 0, 0, 1] );
			await scene.Csr.Compiled;
			expect( loadSurface ).toHaveBeenCalledExactlyOnceWith(
				models, url, source.expected, source.path, expect.any( AbortSignal ),
			);
		} finally {
			registry.Clear();
		}
	} finally {
		probes.atlas.dispose();
		vi.doUnmock( "virtual:cse/part/BakedLightingRender" );
		vi.resetModules();
	}
} );

it( "owns lightmaps through mesh removal, late completion and load failure", async () => {
	const { Make } = Three();
	const scene = await CsrWorkerScene.Create( Init(), { Make } );
	let resolveTexture!: ( texture: Texture ) => void;
	const pending = new Promise<Texture>( ( resolve ) => {
		resolveTexture = resolve;
	} );
	const load = vi.fn( ( _source: unknown, _signal: AbortSignal ) => pending );
	const texture = new Texture();
	const disposed = vi.fn();
	texture.addEventListener( "dispose", disposed );
	const registry = new CsrRegistry(
		scene.Csr, async () => ( {} as CsModels ), false, false, null, true, load,
	);
	const mesh = {
		shape: RendMesh.Triangles as const, vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0],
		lightmapUvs: [0, 0, 1, 0, 0, 1],
		lightmap: {
			manifestUrl: "/hall.cselight", path: "hall.ktx2",
			expected: { solver: "fixture", quality: "Test" as const,
				hashes: { geometry: "", materials: "", lights: "", uv: "", settings: "" } },
		},
	};
	const pose: Parameters<CsrRegistry["Spawn"]>[2] = [0, 0, 0, 0, 0, 0, 1];
	registry.Spawn( 1, mesh, pose );
	registry.Remove( 1 );
	expect( load.mock.calls[0]?.[1].aborted ).toBe( true );
	resolveTexture( texture );
	await pending;
	expect( disposed ).toHaveBeenCalledOnce();

	const activeTexture = new Texture();
	const disposeActive = vi.spyOn( activeTexture, "dispose" );
	load.mockResolvedValueOnce( activeTexture );
	registry.Spawn( 2, mesh, pose );
	await scene.Csr.Compiled;
	const surface = scene.Csr.Scene.children.find( child => child instanceof Mesh ) as Mesh;
	expect( surface.material ).toHaveProperty( "lightMap", activeTexture );
	expect( disposeActive ).not.toHaveBeenCalled();
	registry.Remove( 2 );
	expect( disposeActive ).toHaveBeenCalledOnce();

	const error = vi.spyOn( Logger, "LogError" ).mockImplementation( () => undefined );

	try {
		load.mockRejectedValueOnce( new Error( "Lightmap unavailable" ) );
		registry.Spawn( 3, mesh, pose );
		await vi.waitFor( () => expect( error ).toHaveBeenCalledExactlyOnceWith(
			"[BakedLighting] Error: Lightmap unavailable",
		) );
		expect( scene.Csr.Has( 3 ) ).toBe( true );
		load.mockRejectedValueOnce( new Error( "Cancelled lightmap" ) );
		registry.Spawn( 4, mesh, pose );
		registry.Remove( 4 );
		await new Promise( resolve => setTimeout( resolve, 0 ) );
		expect( error ).toHaveBeenCalledOnce();
	} finally {
		registry.Clear();
		error.mockRestore();
	}
} );

/** three.js's renderer stood in for, on a WebGL2 context whose fences the test signals. */
function Three() {
	const busy = { frames: 0 };
	const three: RendererLike & Record<string, unknown> = {
		// uncapped, the frames not shown go into a target of the canvas's size
		setRenderTarget: vi.fn(),
		getDrawingBufferSize: vi.fn( ( size: { set( x: number, y: number ): unknown; } ) => size.set( 64, 48 ) ),
		init: vi.fn( async () => undefined ),
		setPixelRatio: vi.fn(),
		setSize: vi.fn(),
		render: vi.fn(),
		compileAsync: vi.fn( async () => undefined ),
		dispose: vi.fn(),
		shadowMap: { enabled: false },
		info: { render: { drawCalls: 2, triangles: 24 } },
		backend: {},
	};

	return { three, busy, Make: () => three };
}

const Init = ( more: Record<string, unknown> = {} ) => ( {
	type: RenderMsg.Init,
	// (a WebGL2 context, as a browser without WebGPU has)
	canvas: { width: 1600, height: 900, getContext: () => ( {} ) } as unknown as OffscreenCanvas,
	gameLogicPort: {} as MessagePort,
	devMode: false,
	width: 800,
	height: 450,
	devicePixelRatio: 2,
	...more,
} ) as Parameters<typeof CsrWorkerScene.Create>[0];

describe( "the render worker's scene on CSRender", () => {
	it( "cleans a rejected private triangle without releasing another upload owner's slot", async () => {
		const { Make } = Three();
		const { Scene: scene, Registry: registry } = await Part.Create( Init(), { Make } );
		const upload = scene.InstanceUpload!,
			owner = {};
		const triangle = { shape: RendMesh.Triangles as const, vertices: [ -1, 0, 0, 1, 0, 0, 0, 1, 0 ] };
		const forget = vi.spyOn( scene.Csr, "ForgetMaterial" );

		upload.TakeEntitySlot( 11, owner );
		expect( () => registry.Spawn( 1, triangle, [ 0, 0, 0, 0, 0, 0, 1 ], [ 1, 0, 0 ], 11 ) ).toThrow( /already/ );
		expect( upload.Materials.Count ).toBe( 0 );
		expect( scene.Csr.StaticBundle.children ).toHaveLength( 0 );
		expect( forget ).toHaveBeenCalledOnce();
		expect( registry.Describe( 1 ) ).toBeNull();
		expect( () => upload.TakeEntitySlot( 11, {} ) ).toThrow( /already/ );
		upload.FreeEntitySlot( 11, owner );
		registry.Spawn( 1, triangle, [ 2, 0, 0, 0, 0, 0, 1 ], undefined, 11 );
		scene.Csr.BeforeRender.forEach( f => f() );
		expect( upload.Table.Data[11 * 40 + 12] ).toBe( 2 );
		registry.Clear();
		expect( upload.Materials.Count ).toBe( 0 );
	} );

	it( "keeps a triangle's GPU row and releases its private draw and resources exactly once", async () => {
		const { Make } = Three();
		const { Scene: scene, Registry: registry } = await Part.Create( Init(), { Make } );
		const upload = scene.InstanceUpload!;
		const triangle = { shape: RendMesh.Triangles as const, vertices: [ -1, 0, 0, 1, 0, 0, 0, 1, 0 ] };
		const flush = () => scene.Csr.BeforeRender.forEach( f => f() );

		registry.Spawn( 1, triangle, [ 3, 0, 0, 0, 0, 0, 1 ], [ 1, 0, 0 ], 23 );
		registry.Spawn( 2, triangle, [ -2, 0, 0, 0, 0, 0, 1 ], undefined, 7 );
		flush();
		expect( registry.Describe( 1 )?.Batched ).toBe( false );
		expect( upload.Table.Data[23 * 40 + 12] ).toBe( 3 );
		const meshes = scene.Csr.StaticBundle.children.filter( c => c instanceof InstancedMesh ) as InstancedMesh[];
		const [ first, second ] = meshes;
		const material = first!.material as MeshLambertNodeMaterial;
		const materialId = upload.Table.Data[23 * 40 + 36]!;
		const geometryDisposed = vi.spyOn( first!.geometry, "dispose" ),
			materialDisposed = vi.spyOn( material, "dispose" );

		expect( [ material.side, ( second!.material as MeshLambertNodeMaterial ).side ] ).toEqual( [ DoubleSide, FrontSide ] );
		expect( upload.Materials.Get( materialId ) ).toBe( material );
		expect( upload.Materials.Count ).toBe( 2 );
		upload.AdvanceFrame();
		registry.ApplyTransformBatch( new Float64Array( [ 23, 4, 0, 0, 0, 0, 0, 1 ] ), 1 );
		registry.SetColor( 1, [ 0, 1, 0 ] ); flush();
		expect( [ upload.Table.Data[23 * 40 + 12], upload.Table.Data[23 * 40 + 28], upload.Table.Data[23 * 40 + 33] ] ).toEqual( [ 4, 3, 1 ] );
		registry.SetVisible( 1, false ); flush();
		expect( first!.count ).toBe( 0 );
		registry.SetVisible( 1, true ); flush();
		expect( first!.count ).toBe( 1 );
		registry.UseBatch( true ); flush();
		expect( first!.userData["cseCovered"] ).not.toBe( true );
		registry.Remove( 1 ); registry.Remove( 1 ); upload.Publish();
		expect( geometryDisposed ).toHaveBeenCalledOnce(); expect( materialDisposed ).toHaveBeenCalledOnce();
		expect( upload.Materials.Get( materialId ) ).toBeNull();
		expect( scene.Csr.StaticBundle.children ).not.toContain( first );
		registry.Spawn( 3, triangle, [ 8, 0, 0, 0, 0, 0, 1 ], [ 0, 0, 1 ], 23 );
		registry.Remove( 1 ); flush();
		expect( upload.Table.Data[23 * 40 + 12] ).toBe( 8 );
		expect( upload.Table.Data[23 * 40 + 28] ).toBe( 8 );
		registry.Clear(); registry.Clear();
		expect( upload.Materials.Count ).toBe( 0 );
		expect( geometryDisposed ).toHaveBeenCalledOnce(); expect( materialDisposed ).toHaveBeenCalledOnce();
		const own = new CsrRegistry( scene.Csr, async () => ( {} as CsModels ), false, false, upload );

		own.Spawn( 10, triangle, [ 0, 0, 0, 0, 0, 0, 1 ], undefined, 42 );
		expect( own.Describe( 10 ) ).toBeNull(); expect( scene.Csr.Has( 10 ) ).toBe( true );
		own.Clear();
	} );

	it( "writes resolvable material indices for bound and compatibility pools and releases them on clear", async () => {
		const { Make } = Three();
		const { Scene: scene, Registry: registry } = await Part.Create( Init(), { Make } );
		const upload = scene.InstanceUpload!;
		const box = { shape: RendMesh.Box as const, size: [ 1, 1, 1 ] as [ number, number, number ] };

		registry.Spawn( 1, box, [ 1, 0, 0, 0, 0, 0, 1 ], undefined, 23 );
		registry.Spawn( 2, { shape: RendMesh.Sphere, diameter: 1 }, [ 2, 0, 0, 0, 0, 0, 1 ], undefined, 7 );
		registry.Spawn( 3, box, [ 3, 0, 0, 0, 0, 0, 1 ] );
		scene.Csr.BeforeRender.forEach( before => before() );
		const indices = [ upload.Table.Data[23 * 40 + 36]!, upload.Table.Data[7 * 40 + 36]!, upload.Pooled.Table.Data[36]! ];
		const pools = scene.Csr.StaticBundle.children as InstancedMesh[];

		expect( new Set( indices ).size ).toBe( 3 );
		expect( indices.every( index => index > 0 && Number.isInteger( index ) ) ).toBe( true );
		expect( upload.Materials.Count ).toBe( 3 );
		for ( const index of indices ) {
			expect( pools.some( pool => pool.material === upload.Materials.Get( index ) ) ).toBe( true );
		}
		registry.SetColor( 1, [ 0, 1, 0 ] );
		registry.ApplyTransformBatch( new Float64Array( [ 23, 8, 0, 0, 0, 0, 0, 1 ] ), 1 );
		scene.Csr.BeforeRender.forEach( before => before() );
		expect( upload.Table.Data[23 * 40 + 36] ).toBe( indices[0] );
		registry.Clear();
		expect( upload.Materials.Count ).toBe( 0 );
		expect( indices.map( index => upload.Materials.Get( index ) ) ).toEqual( [ null, null, null ] );
		upload.Dispose();
	} );

	it( "addresses bound entities by render slot across pools and keeps legacy rows out of their batch", async () => {
		const { Make } = Three();
		const { Scene: scene, Registry: registry } = await Part.Create( Init(), { Make } );
		const upload = scene.InstanceUpload!;
		const box = { shape: RendMesh.Box as const, size: [ 1, 1, 1 ] as [ number, number, number ] };
		const prepare = () => scene.Csr.BeforeRender.forEach( before => before() );
		const row = ( slot: number ) => [ upload.Table.Data[slot * 40 + 12], upload.Table.Data[slot * 40 + 28] ];

		registry.UseBatch( true );
		registry.Spawn( 1, box, [ 1, 0, 0, 0, 0, 0, 1 ], undefined, 40 );
		registry.Spawn( 2, box, [ 2, 0, 0, 0, 0, 0, 1 ], undefined, 7 );
		registry.Spawn( 3, box, [ 9, 0, 0, 0, 0, 0, 1 ] ); // No render slot: compatibility table.
		registry.Spawn( 4, { shape: RendMesh.Sphere, diameter: 1 }, [ 4, 0, 0, 0, 0, 0, 1 ], undefined, 3 );
		for ( let i = 0; i < 17; i++ ) {
			registry.Spawn( 100 + i, box, [ i, 0, 0, 0, 0, 0, 1 ], undefined, 100 + i );
		}
		prepare();
		expect( row( 40 ) ).toEqual( [ 1, 1 ] );
		expect( row( 7 ) ).toEqual( [ 2, 2 ] );
		expect( row( 3 ) ).toEqual( [ 4, 4 ] );
		expect( upload.Pooled.Table.Data[12] ).toBe( 9 );
		const pools = scene.Csr.StaticBundle.children as InstancedMesh[];

		expect( pools.filter( p => ( p.userData as { cseCovered?: boolean; } ).cseCovered ).length ).toBe( 2 );
		expect( pools.filter( p => !( p.userData as { cseCovered?: boolean; } ).cseCovered ).length ).toBe( 1 );
		registry.Remove( 1 ); // Compacts the box pool, never moves the GPU rows.
		registry.Spawn( 99, { shape: RendMesh.Sphere, diameter: 1 }, [ 42, 0, 0, 0, 0, 0, 1 ], undefined, 40 );
		prepare();
		expect( row( 40 ) ).toEqual( [ 42, 42 ] );
		expect( row( 7 ) ).toEqual( [ 2, 2 ] );
		registry.Remove( 1 );
		expect( () => upload.TakeEntitySlot( 40, {} ) ).toThrow( /already/ );
		registry.Clear();
		expect( () => upload.TakeEntitySlot( 40, {} ) ).not.toThrow();
		upload.Dispose();
	} );

	it( "settles an unslotted compatibility instance on the scene's completed frame boundary", async () => {
		const { three, Make } = Three();
		const made = await CsrWorkerScene.Create( Init(), { Make } );
		const frames: Array<() => void> = [];
		const scene = new CsrWorkerScene( ( made as unknown as { _renderer: never; } )._renderer, Init().canvas, run => frames.push( run ) );
		const registry = new CsrRegistry( scene.Csr, async () => ( {} as CsModels ), true, false, scene.InstanceUpload );
		const rows: number[][] = [];

		registry.Spawn( 1, { shape: RendMesh.Box, size: [ 1, 1, 1 ] }, [ 1, 0, 0, 0, 0, 0, 1 ] );
		vi.mocked( three.render ).mockImplementation( () => {
			const data = scene.InstanceUpload!.Pooled.Table.Data;

			rows.push( [ data[12]!, data[28]! ] );
		} );
		scene.RunRenderLoop( () => true ); frames.shift()!();
		registry.SetColor( 1, [ 0, 1, 0 ] );
		// Legacy entity poses still use their ordinary registry entry.
		const entry = ( registry as unknown as { _entries: Map<number, { Pool: { SetPose( ...args: number[] ): void; }; Slot: number; }>; } )._entries.get( 1 )!;

		entry.Pool.SetPose( entry.Slot, 5, 0, 0, 0, 0, 0, 1 );
		await scene.Warm(); frames.shift()!(); frames.shift()!();
		expect( rows ).toEqual( [ [ 1, 1 ], [ 5, 1 ], [ 5, 5 ] ] );
		expect( scene.InstanceUpload!.Pooled.Table.Dirty() ).toBeNull();
		registry.Clear(); scene.InstanceUpload!.Dispose();
	} );

	it( "advances shared matrix history after a successful draw, never during warm-up or failed draws", async () => {
		const { three, Make } = Three();
		const made = await CsrWorkerScene.Create( Init(), { Make } );
		const frames: Array<() => void> = [];
		const scene = new CsrWorkerScene( ( made as unknown as { _renderer: never; } )._renderer, Init().canvas, run => frames.push( run ) );
		const registry = new CsrRegistry( scene.Csr, async () => ( {} as CsModels ), true, false, scene.InstanceUpload );
		const rows: number[][] = [];

		vi.mocked( three.render ).mockImplementation( () => {
			const data = scene.InstanceUpload!.Table.Data;

			rows.push( [ data[12]!, data[28]! ] );
		} );
		registry.Spawn( 1, { shape: RendMesh.Box, size: [ 1, 1, 1 ] }, [ 1, 0, 0, 0, 0, 0, 1 ], [ 1, 0, 0 ], 0 );
		scene.RunRenderLoop( () => true );
		frames.shift()!();
		registry.ApplyTransformBatch( new Float64Array( [ 0, 5, 0, 0, 0, 0, 0, 1 ] ), 1 );
		await scene.Warm();
		registry.SetColor( 1, [ 0, 1, 0 ] );
		await scene.Warm();
		expect( scene.InstanceUpload!.Table.Data[28] ).toBe( 1 );
		frames.shift()!();
		expect( rows ).toEqual( [ [ 1, 1 ], [ 5, 1 ] ] );
		const resource = scene.InstanceUpload!.Texture!;

		resource.clearUpdateRanges();
		frames.shift()!();
		expect( rows.at( -1 ) ).toEqual( [ 5, 5 ] );
		expect( resource.updateRanges ).toEqual( [ { start: 0, count: 1 } ] );
		registry.ApplyTransformBatch( new Float64Array( [ 0, 9, 0, 0, 0, 0, 0, 1 ] ), 1 );
		vi.mocked( three.render ).mockImplementationOnce( () => {
			throw Error( "draw failed" );
		} );
		expect( () => frames.shift()!() ).toThrow( "draw failed" );
		expect( scene.InstanceUpload!.Table.Data[28] ).toBe( 5 );
		// Restarting the display scheduler retries the uncommitted draw.
		scene.RunRenderLoop( () => true );
		frames.shift()!();
		expect( rows.at( -1 ) ).toEqual( [ 9, 5 ] );
		registry.Clear();
	} );

	it( "warms actual scene objects after pending materials have been installed", async () => {
		const { three, Make } = Three();
		const scene = await CsrWorkerScene.Create( Init(), { Make } );
		let finish!: () => void;

		vi.mocked( three.compileAsync ).mockImplementationOnce( () => new Promise<void>( ( resolve ) => {
			finish = resolve;
		} ) );
		scene.Csr.Spawn( 42, { Kind: "Box", Size: [ 1, 1, 1 ] }, [ 0, 0, 0, 0, 0, 0, 1 ] );
		const warming = scene.Warm();

		await vi.waitFor( () => expect( three.compileAsync ).toHaveBeenCalledOnce() );
		expect( scene.Csr.Ready( 42 ) ).toBe( false );
		finish();
		await warming;
		expect( scene.Csr.Ready( 42 ) ).toBe( true );
		expect( three.compileAsync ).toHaveBeenCalledTimes( 2 );
		expect( three.compileAsync ).toHaveBeenLastCalledWith(
			scene.Csr.Scene, scene.Csr.Camera, scene.Csr.Scene,
		);
		scene.Csr.Clear();
	} );

	it( "starts on the page's canvas with what it asked for, and is sized", async () => {
		const { three, Make } = Three();
		const scene = await CsrWorkerScene.Create( Init( { gpu: "webgl2", antialias: "msaa", gl1Bare: true } ), { Make } );

		expect( three.setSize ).toHaveBeenCalledWith( 800, 450, false );
		expect( scene.Csr.Camera.aspect ).toBeCloseTo( 800 / 450 );
		expect( scene.GpuInfo ).toEqual( { renderer: "CSRender (WebGL2)", gpu: "", width: 1600, height: 900, uncappedPacing: "display", rhiBatching: false } );
		const renderer = ( scene as unknown as {
			_renderer: { BatchingActive: boolean; SubmissionStats: object; };
		} )._renderer;
		vi.spyOn( renderer, "BatchingActive", "get" ).mockReturnValue( true );
		vi.spyOn( renderer, "SubmissionStats", "get" ).mockReturnValue( {
			Commands: 3, Submissions: 2, MaxPending: 1, SubmitMs: 0.5,
		} );
		expect( scene.GpuInfo ).toMatchObject( {
			rhiBatching: true, rhiCommands: 3, rhiSubmissions: 2,
			rhiMaxPending: 1, rhiSubmitMs: 0.5,
		} );
		scene.SetClearColor( 1, 0, 0 );
		scene.PoseCamera( { transform: [ 1, -3, 2, 0, 0, 0, 1 ], fov: Math.PI / 3 } );
		expect( scene.Csr.Camera.position.toArray() ).toEqual( [ 1, -3, 2 ] );
		// a zero height: no division by it
		scene.Resize( 10, 0, 1 );
		expect( scene.Csr.Camera.aspect ).toBe( 10 );
		// no options, no ?gpu=: the best there is (Node: three.js's renderer can't start)
		await expect( CsrWorkerScene.Create( Init() ) ).rejects.toThrow();
	} );

	it( "draws at the display's rate: every frame, timed, with what was drawn", async () => {
		const { three, Make } = Three();
		const frames: ( () => void )[] = [];
		const scene = await CsrWorkerScene.Create( Init(), { Make } );
		const capped = new CsrWorkerScene( ( scene as unknown as { _renderer: never; } )._renderer, Init().canvas, ( run ) => frames.push( run ) );
		const before = vi.fn( () => true as boolean | void );

		capped.RunRenderLoop( before );
		frames.shift()!();
		before.mockReturnValue( undefined );
		frames.shift()!();
		before.mockReturnValue( true );
		frames.shift()!();
		expect( three.render ).toHaveBeenCalledTimes( 3 );
		const perf = capped.Perf.Take();

		expect( [ perf["frame"]?.length, perf["fresh"]?.length, perf["draws"], perf["triangles"]?.[0] ] ).toEqual( [ 2, 1, [ 2, 2, 2 ], 24 ] );
		// the default frame clock: the worker's requestAnimationFrame
		const raf = vi.fn();

		vi.stubGlobal( "self", { requestAnimationFrame: raf } );
		new CsrWorkerScene( ( scene as unknown as { _renderer: never; } )._renderer, Init().canvas ).RunRenderLoop( before );
		expect( raf ).toHaveBeenCalledTimes( 1 );
		vi.unstubAllGlobals();
	} );

	it( "posted work runs two tasks a turn and keeps the rest", async () => {
		const { Make } = Three();
		const scene = await CsrWorkerScene.Create( Init(), { Make } );
		const ran: number[] = [];

		scene.Post( () => ran.push( 1 ) );
		scene.Post( () => ran.push( 2 ) );
		scene.Post( () => ran.push( 3 ) );
		expect( scene.Drain( 2 ) ).toBe( true );
		expect( ran ).toEqual( [ 1, 2 ] );
		expect( scene.Drain( 2 ) ).toBe( false );
		expect( ran ).toEqual( [ 1, 2, 3 ] );
	} );

	it( "prepares queued work and shaders while loading without drawing the world", async () => {
		vi.useFakeTimers();
		const { three, Make } = Three();
		const made = await CsrWorkerScene.Create( Init(), { Make } );
		const frames: Array<() => void> = [];
		const scene = new CsrWorkerScene( ( made as unknown as { _renderer: never; } )._renderer, Init().canvas, ( run ) => frames.push( run ) );
		const ran: number[] = [];
		const before = vi.fn( () => true );
		scene.SetLoading( true );
		scene.SetLoading( true );
		scene.RunRenderLoop( before );
		for ( let i = 0; i < 7; i++ ) {
			scene.Post( () => ran.push( i ) );
		}
		frames.shift()!();
		vi.advanceTimersByTime( 4 );
		expect( ran ).toEqual( [0, 1, 2, 3, 4, 5, 6] );
		expect( before ).toHaveBeenCalled();
		expect( three.render ).not.toHaveBeenCalled();
		await scene.Compile( new Mesh() );
		expect( three.compileAsync ).toHaveBeenCalledOnce();
		scene.SetLoading( false );
		frames.shift()!();
		expect( three.render ).toHaveBeenCalledOnce();
	} );

	it( "drains posted chunks between display frames without an uncapped channel or extra draws", async () => {
		vi.useFakeTimers();
		const { three, Make } = Three();
		const made = await CsrWorkerScene.Create( Init(), { Make } );
		const frames: Array<() => void> = [];
		const scene = new CsrWorkerScene( ( made as unknown as { _renderer: never; } )._renderer, Init().canvas, ( run ) => frames.push( run ) );
		const ran: number[] = [];

		scene.RunRenderLoop( () => true );
		for ( let i = 0; i < 7; i++ ) {
			scene.Post( () => ran.push( i ) );
		}
		frames.shift()!();
		expect( ran ).toEqual( [ 0, 1 ] );
		vi.advanceTimersByTime( 1 );
		expect( ran ).toEqual( [ 0, 1, 2, 3 ] );
		vi.advanceTimersByTime( 2 );
		expect( ran ).toEqual( [ 0, 1, 2, 3, 4, 5, 6 ] );
		expect( three.render ).toHaveBeenCalledTimes( 1 );
		await scene.Compile( new Mesh() );
		expect( three.compileAsync ).toHaveBeenCalledOnce();
	} );

	it( "services queued chunks while uncapped has no fresh state or waits for its frame cap", async () => {
		vi.useFakeTimers( { toFake: [ "setTimeout", "clearTimeout" ] } );
		let now = 5000;
		vi.spyOn( performance, "now" ).mockImplementation( () => now );
		const { three, Make } = Three();
		const made = await CsrWorkerScene.Create( Init(), { Make } );
		const renderer = ( made as unknown as { _renderer: ConstructorParameters<typeof CsrWorkerScene>[0]; } )._renderer;
		const scene = new CsrWorkerScene( renderer, Init().canvas, () => undefined );

		vi.spyOn( renderer, "GpuBusy" ).mockReturnValue( false );
		scene.Uncap();
		const loop = ( scene as unknown as {
			_scheduler: { Tick(): void; _kick: ReturnType<typeof vi.fn>; };
		} )._scheduler;

		loop._kick = vi.fn();
		const before = vi.fn( () => false );
		const ran: number[] = [];

		scene.RunRenderLoop( before );
		for ( let i = 0; i < 5; i++ ) {
			scene.Post( () => ran.push( i ) );
		}
		loop.Tick();
		expect( ran ).toEqual( [ 0, 1 ] );
		expect( three.render ).not.toHaveBeenCalled();
		vi.advanceTimersByTime( 1 );
		before.mockReturnValue( true );
		loop.Tick();
		expect( ran ).toEqual( [ 0, 1, 2, 3 ] );
		expect( three.render ).toHaveBeenCalledTimes( 1 );
		loop.Tick();
		scene.SetFrameLimit( false, 10 );
		now += 1;
		for ( let i = 5; i < 8; i++ ) {
			scene.Post( () => ran.push( i ) );
		}
		loop.Tick();
		expect( ran ).toEqual( [ 0, 1, 2, 3, 4, 5, 6 ] );
		expect( three.render ).toHaveBeenCalledTimes( 2 );
		scene.SetFrameLimit( true, 0 );
		scene.Drain( 2 );
	} );

	it( "r.GpuTime: each frame's GPU time a \"gpu\" span from its start, read every 16 frames, one read at a time", async () => {
		const frames: ( () => void )[] = [];
		const reads: ( ( frames: Array<[ number, number ]> ) => void )[] = [];
		let frame = 0;
		const renderer = {
			Timer: null, ShowEveryMs: 0, Info: { Draws: 0, Triangles: 0 },
			Render: vi.fn( () => {
				frame++;
			} ),
			get Frame(): number {
				return frame;
			},
			MeasureGpu: vi.fn( ( on: boolean ) => on ),
			GpuFrames: vi.fn( () => new Promise<Array<[ number, number ]>>( ( done ) => reads.push( done ) ) ),
		};
		const span = vi.spyOn( Trace, "Span" );
		const scene = new CsrWorkerScene( renderer as never, Init().canvas, ( run ) => frames.push( run ) );
		const Draw = ( count: number ): void => {
			for ( let i = 0; i < count; i++ ) {
				frames.shift()!();
			}
		};

		scene.RunRenderLoop( () => true );
		// off: nothing asked
		Draw( 20 );
		expect( renderer.GpuFrames ).not.toHaveBeenCalled();
		scene.MeasureGpu( true );
		// read at the 16th frame; the next ones wait for that read
		Draw( 17 );
		expect( renderer.GpuFrames ).toHaveBeenCalledTimes( 1 );
		reads[0]!( [ [ 21, 2.5 ], [ 999, 1 ] ] );
		await vi.waitFor( () => expect( span.mock.calls.filter( ( call ) => call[0] === "gpu" ) ).toHaveLength( 1 ) );
		const [ , begin, end ] = span.mock.calls.find( ( call ) => call[0] === "gpu" )!;

		expect( end - begin ).toBeCloseTo( 2.5 );
		// frames whose times never come are let go
		for ( let i = 0; i < 20; i++ ) {
			Draw( 1 );
			await Promise.resolve();
			reads.at( -1 )?.( [] );
			await Promise.resolve();
			await Promise.resolve();
		}
		Draw( 260 );
		reads.at( -1 )!( [] );
		const { _gpuTiming } = scene as unknown as {
			_gpuTiming: { _gpuStarts: Map<number, number>; };
		};
		await vi.waitFor( () => expect( _gpuTiming._gpuStarts.size ).toBe( 0 ) );
		scene.MeasureGpu( false );
		const asked = renderer.GpuFrames.mock.calls.length;

		Draw( 40 );
		expect( renderer.GpuFrames.mock.calls.length ).toBe( asked );
		span.mockRestore();
	} );

	it( "uncapped draws a new state and waits while two GPU frames are in flight", async () => {
		Trace.Start();
		const wait = vi.spyOn( Trace, "Wait" );
		const { three, Make } = Three();
		const scene = await CsrWorkerScene.Create( Init(), { Make } );
		const renderer = ( scene as unknown as {
			_renderer: { GpuBusy: ( max: number ) => boolean; };
		} )._renderer;
		const busy = vi.spyOn( renderer, "GpuBusy" ).mockReturnValue( false );
		let allow = 1;

		scene.Uncap();
		scene.RunRenderLoop( () => {
			if ( allow <= 0 ) {
				return false;
			}
			allow--;
			return true;
		} );
		await vi.waitFor( () => expect( three.render ).toHaveBeenCalledTimes( 1 ) );
		await new Promise( ( done ) => setTimeout( done, 20 ) );
		expect( three.render ).toHaveBeenCalledTimes( 1 );
		allow = 1;
		scene.Wake();
		await vi.waitFor( () => expect( three.render ).toHaveBeenCalledTimes( 2 ) );
		busy.mockReturnValue( true );
		expect( busy ).toHaveBeenCalledWith( 2 );
		allow = 1;
		scene.Wake();
		await new Promise( ( done ) => setTimeout( done, 20 ) );
		expect( three.render ).toHaveBeenCalledTimes( 2 );
		busy.mockReturnValue( false );
		await vi.waitFor( () => expect( three.render ).toHaveBeenCalledTimes( 3 ) );
		expect( wait.mock.calls.some( ( call ) => (
			call[0] === "gpu.backpressure" && call[2] > call[1]
		) ) ).toBe( true );
		expect( wait.mock.calls.some( ( call ) => (
			call[0] === "render.noState" && call[2] >= call[1]
		) ) ).toBe( true );
	} );

	it( "uncapped follows t.MaxFPS and does not wait for the display", async () => {
		vi.useFakeTimers( { toFake: ["setTimeout", "clearTimeout"] } );
		let now = 5000;
		let park = false;
		vi.spyOn( performance, "now" ).mockImplementation( () => {
			if ( park ) {
				now += 0.05;
			}
			return now;
		} );
		const { three, Make } = Three();
		const made = await CsrWorkerScene.Create( Init(), { Make } );
		const renderer = ( made as unknown as {
			_renderer: ConstructorParameters<typeof CsrWorkerScene>[0];
		} )._renderer;
		const frames: ( () => void )[] = [];
		const scene = new CsrWorkerScene( renderer, Init().canvas, ( run ) => {
			frames.push( run );
		} );
		const busy = vi.spyOn( renderer, "GpuBusy" ).mockReturnValue( false );
		vi.spyOn( renderer, "GpuEvents", "get" ).mockReturnValue( true );
		const before = vi.fn( () => true );
		const loop = ( scene as unknown as {
			_scheduler: { Tick(): void; _kick: ReturnType<typeof vi.fn>; };
		} )._scheduler;

		scene.Uncap();
		loop._kick = vi.fn();
		loop.Tick(); // the loop is not installed yet
		expect( loop._kick ).toHaveBeenCalledTimes( 1 );
		expect( before ).not.toHaveBeenCalled();
		expect( frames ).toHaveLength( 0 );
		expect( renderer.ShowEveryMs ).toBe( 4 );
		expect( renderer.OnGpuProgress ).toEqual( expect.any( Function ) );
		expect( scene.GpuInfo ).toMatchObject( { uncappedPacing: "uncapped" } );
		scene.RunRenderLoop( before );
		expect( loop._kick ).toHaveBeenCalledTimes( 2 );
		expect( frames ).toHaveLength( 0 );
		busy.mockReturnValue( true );
		loop.Tick();
		expect( busy ).toHaveBeenLastCalledWith( 2 );
		expect( before ).not.toHaveBeenCalled();
		expect( three.render ).not.toHaveBeenCalled();
		expect( vi.getTimerCount() ).toBe( 0 );
		const parked = loop._kick.mock.calls.length;
		renderer.OnGpuProgress!();
		renderer.OnGpuProgress!();
		expect( loop._kick ).toHaveBeenCalledTimes( parked + 1 );
		vi.spyOn( renderer, "GpuEvents", "get" ).mockReturnValue( false );
		loop.Tick();
		expect( vi.getTimerCount() ).toBe( 1 );
		vi.advanceTimersByTime( 1 );
		expect( loop._kick ).toHaveBeenCalledTimes( parked + 2 );
		vi.spyOn( renderer, "GpuEvents", "get" ).mockReturnValue( true );
		busy.mockReturnValue( false );
		before.mockReturnValueOnce( false );
		loop.Tick();
		expect( before ).toHaveBeenCalledTimes( 1 );
		expect( three.render ).not.toHaveBeenCalled();
		scene.Wake();
		expect( loop._kick ).toHaveBeenCalledTimes( parked + 3 );
		loop.Tick();
		expect( before ).toHaveBeenCalledTimes( 2 );
		expect( three.render ).toHaveBeenCalledTimes( 1 );
		scene.SetFrameLimit( false, 5000 );
		now = 5000.05;
		park = true;
		loop.Tick();
		expect( before ).toHaveBeenCalledTimes( 3 );
		expect( vi.getTimerCount() ).toBe( 0 );
		park = false;
		scene.SetFrameLimit( false, 20 );
		now += 10;
		loop.Tick();
		expect( before ).toHaveBeenCalledTimes( 3 );
		expect( vi.getTimerCount() ).toBe( 1 );
		loop.Tick();
		expect( vi.getTimerCount() ).toBe( 1 );
		vi.advanceTimersByTime( 50 );
		now += 50;
		loop.Tick();
		expect( before ).toHaveBeenCalledTimes( 4 );
		expect( three.render ).toHaveBeenCalledTimes( 3 );
		scene.SetFrameLimit( true, 100 );
		now += 1000;
		expect( scene.GpuInfo["uncappedPacing"] ).toBe( "display" );
		expect( renderer.OnGpuProgress ).toBeNull();
		expect( frames ).toHaveLength( 1 );
		frames.pop()!();
		expect( three.render ).toHaveBeenCalledTimes( 4 );
		scene.SetFrameLimit( false, 0 );
		expect( renderer.ShowEveryMs ).toBe( 4 );
		expect( scene.GpuInfo["uncappedPacing"] ).toBe( "uncapped" );
	} );

	it( "switches between the display's rate and uncapped at once, and holds t.MaxFPS", async () => {
		const { three, Make } = Three();
		const frames: ( () => void )[] = [];
		const made = await CsrWorkerScene.Create( Init(), { Make } );
		const renderer = ( made as unknown as { _renderer: { GpuBusy: () => boolean; ShowEveryMs: number; }; } )._renderer;

		vi.spyOn( renderer, "GpuBusy" ).mockReturnValue( false );
		const scene = new CsrWorkerScene( renderer as never, Init().canvas, ( run ) => frames.push( run ) );

		// before the loop runs: only remembered
		scene.SetFrameLimit( false, 0 );
		scene.SetFrameLimit( true, 0 );
		expect( frames ).toHaveLength( 0 );
		expect( scene.Resources ).toEqual( {
			"Gpu.geometries": 0, "Gpu.textures": 0, "Gpu.programs": 0, "Gpu.renderTargets": 0, "Gpu.uniformBuffers": 0, "Memory.Gpu": 0,
		} );
		( three as { info: object; } ).info = { ...three.info as object, memory: { geometries: 3, total: 99 } };
		expect( scene.Resources["Gpu.geometries"] ).toBe( 3 );
		expect( scene.Resources["Memory.Gpu"] ).toBe( 99 );
		scene.RunRenderLoop( () => true );
		frames.shift()!();
		expect( three.render ).toHaveBeenCalledTimes( 1 );
		// the same mode again: nothing changes
		scene.SetFrameLimit( true, 0 );
		// r.VSync 0: the uncapped loop takes over, the display's frame stops
		scene.SetFrameLimit( false, 0 );
		expect( renderer.ShowEveryMs ).toBe( 4 );
		await vi.waitFor( () => expect( ( three.render as ReturnType<typeof vi.fn> ).mock.calls.length ).toBeGreaterThan( 3 ) );
		frames.shift()!();
		expect( frames ).toHaveLength( 0 );
		// t.MaxFPS 100 uncapped: at most a frame every 10 ms
		scene.SetFrameLimit( false, 100 );
		await new Promise( ( done ) => setTimeout( done, 15 ) );
		const count = ( three.render as ReturnType<typeof vi.fn> ).mock.calls.length;

		await new Promise( ( done ) => setTimeout( done, 45 ) );
		expect( ( three.render as ReturnType<typeof vi.fn> ).mock.calls.length - count ).toBeLessThan( 8 );
		// r.VSync 1 with a cap: back to the display's frames, those too early skipped
		scene.SetFrameLimit( true, 1 );
		expect( renderer.ShowEveryMs ).toBe( 0 );
		await new Promise( ( done ) => setTimeout( done, 20 ) );
		const capped = ( three.render as ReturnType<typeof vi.fn> ).mock.calls.length;

		frames.shift()!();
		expect( ( three.render as ReturnType<typeof vi.fn> ).mock.calls.length ).toBe( capped );
		scene.SetFrameLimit( true, 0 );
		frames.shift()!();
		expect( ( three.render as ReturnType<typeof vi.fn> ).mock.calls.length ).toBe( capped + 1 );
		// off and back on before the display's next frame: still one loop
		scene.SetFrameLimit( false, 0 );
		scene.SetFrameLimit( true, 0 );
		const pending = frames.length;

		for ( const run of frames.splice( 0 ) ) {
			run();
		}
		expect( pending ).toBe( 2 );
		expect( frames ).toHaveLength( 1 );
		// uncapped again before a loop: kicked when it starts
		const idle = new CsrWorkerScene( renderer as never, Init().canvas, ( run ) => frames.push( run ) );

		idle.SetFrameLimit( false, 0 );
		idle.RunRenderLoop( () => undefined );
	} );
} );

describe( "the game's entities in CSRender", () => {
	const Pose: [ number, number, number, number, number, number, number ] = [ 0, 0, 0, 0, 0, 0, 1 ];

	/** A registry on a scene of its own, its models loaded by the test. */
	function Registry( directPhysics = false, upload: GpuInstanceUpload | null = null, pooled = true, blenderPoses = false ) {
		const scene = new CsScene();
		const loads: { url: string; resolve: ( model: CsModel ) => void; reject: ( error: Error ) => void; }[] = [];
		const Load = vi.fn( ( url: string ) => new Promise<CsModel>( ( resolve, reject ) => loads.push( { url, resolve, reject } ) ) );
		const MakeModels = vi.fn( async () => ( { Load } as unknown as CsModels ) );

		return { scene, loads, Load, MakeModels, registry: new CsrRegistry( scene, MakeModels, pooled, directPhysics, upload, blenderPoses ) };
	}

	/** Complete snapshots on the same bounded receiver used by RenderWorker. */
	function Snapshots() {
		const port = {
			onmessage: null as ( ( event: { data: PhysicsToRenderMessage; } ) => void ) | null,
			postMessage: vi.fn(),
		};
		const window = new PhysicsSnapshotWindow( port as unknown as MessagePort );
		const Send = ( step: number, records: number[][], epoch = 3, basis?: "blender" ): void => {
			port.onmessage!( { data: {
				Type: "snapshot", Id: step + 1, Epoch: epoch, Step: step,
				Format: "render-poses", BodyCount: records.length,
				...( basis ? { Basis: basis } : {} ),
				Buffer: new Float64Array( records.flat() ).buffer, Copied: false,
			} } );
		};
		const Reset = ( epoch: number ): void => port.onmessage!( { data: { Type: "reset", Epoch: epoch } } );

		Reset( 3 );
		return { window, Send, Reset, Fail: () => port.onmessage!( { data: { Type: "failed" } } ) };
	}

	const Record = ( slot: number, x: number, id = 42, version = 7 ): number[] => [slot, id, version, x, 0, 0, 0, 0, 0, 1];
	const Box = { shape: RendMesh.Box as const, size: [1, 1, 1] as [number, number, number] };
	const Bind = ( registry: CsrRegistry, slot = 0, id = 42, version = 7, epoch = 3, firstRaw = 70, firstLogical = 2, enabled = 1 ): void => {
		registry.BindPhysicsPoses( new Float64Array( [slot, id, version, epoch, firstRaw, firstLogical, enabled] ), 1 );
	};

	it.each( [ "storage", "texture" ] as const )( "loads a static model into its %s row and releases owned resources on remove, reuse and clear", async kind => {
		const upload = new GpuInstanceUpload( kind ),
			{ scene, loads, registry, Load } = Registry( true, upload );
		const geometry = new BoxGeometry(),
			texture = new Texture(),
			material = new MeshStandardMaterial( { color: 0x57a4de, map: texture } );
		const root = new Group().add( new Mesh( geometry, material ) ),
			model = { Root: root, Animations: [] };
		const assetDisposals = [ geometry, material, texture ].map( asset => {
			const fn = vi.fn(); asset.addEventListener( "dispose", fn ); return fn;
		} );
		const loaded = vi.fn(),
			forget = vi.spyOn( scene, "ForgetMaterial" ); registry.OnGltfLoaded = loaded;
		const mesh = { shape: RendMesh.Gltf as const, rootUrl: "/", sceneFilename: "static.glb" };
		registry.Spawn( 42, mesh, Pose, [ 1, 0, 0 ], 37 ); Bind( registry, 37 );
		expect( registry.CanUsePhysicsPose( 37, 42, 7, 3, 2, 70 ) ).toBe( false );
		registry.ApplyTransformBatch( new Float64Array( [37, 9, 8, 7, 0, 0, 0, 1] ), 1 );
		await vi.waitFor( () => expect( loads ).toHaveLength( 1 ) ); loads[0]!.resolve( model );
		await vi.waitFor( () => expect( registry.Describe( 42 ) ).not.toBeNull() );
		expect( scene.Has( 42 ) ).toBe( false );
		expect( registry.Describe( 42 ) ).toMatchObject( { Position: [9, 8, 7], Color: [1, 1, 1], Batched: false } );
		expect( registry.CanUsePhysicsPose( 37, 42, 7, 3, 2, 70 ) ).toBe( true );
		const draw = scene.StaticBundle.children[0] as InstancedMesh;
		const ownedGeometry = draw.geometry,
			ownedMaterial = draw.material as MeshStandardMaterial;
		const meshDisposed = vi.fn(),
			geometryDisposed = vi.fn(),
			materialDisposed = vi.fn();
		draw.addEventListener( "dispose", meshDisposed ); ownedGeometry.addEventListener( "dispose", geometryDisposed ); ownedMaterial.addEventListener( "dispose", materialDisposed );
		expect( ownedGeometry ).not.toBe( geometry ); expect( ownedMaterial ).not.toBe( material ); expect( ownedMaterial.map ).toBe( texture );
		scene.BeforeRender.forEach( run => run() ); const at = 37 * GpuInstanceFloats;
		expect( upload.Table.Data[at + 12] ).toBe( 9 ); expect( upload.Table.Data[at + 28] ).toBe( 9 );
		expect( upload.Materials.Get( upload.Table.Data[at + 36]! ) ).toBe( ownedMaterial );
		upload.AdvanceFrame(); registry.ApplyTransformBatch( new Float64Array( [37, 10, 8, 7, 0, 0, 0, 1] ), 1 );
		scene.BeforeRender.forEach( run => run() );
		expect( upload.Table.Data[at + 12] ).toBe( 10 ); expect( upload.Table.Data[at + 28] ).toBe( 9 );
		registry.SetColor( 42, [ 0.5, 1, 0.75 ] ); registry.SetVisible( 42, false ); scene.BeforeRender.forEach( run => run() );
		expect( draw.count ).toBe( 0 ); expect( registry.Describe( 42 )!.Visible ).toBe( false );
		registry.SetVisible( 42, true ); scene.BeforeRender.forEach( run => run() );
		expect( upload.Table.Data[at + 12] ).toBe( 10 ); expect( upload.Table.Data[at + 28] ).toBe( 10 ); // Showing again reseeds history.
		registry.Remove( 42 ); registry.Remove( 42 );
		expect( upload.Materials.Count ).toBe( 0 ); expect( scene.StaticBundle.children ).toHaveLength( 0 );
		for ( const fn of [ meshDisposed, geometryDisposed, materialDisposed ] ) {
			expect( fn ).toHaveBeenCalledTimes( 1 );
		}
		expect( forget ).toHaveBeenCalledTimes( 1 );
		registry.Spawn( 99, mesh, Pose, undefined, 37 );
		await vi.waitFor( () => expect( registry.Describe( 99 ) ).not.toBeNull() );
		expect( Load ).toHaveBeenCalledTimes( 1 ); expect( loaded ).toHaveBeenCalledTimes( 2 );
		registry.Clear(); registry.Clear(); expect( upload.Materials.Count ).toBe( 0 );
		for ( const fn of assetDisposals ) {
			expect( fn ).not.toHaveBeenCalled();
		}
		const owner = {}; upload.TakeEntitySlot( 37, owner ); upload.FreeEntitySlot( 37, owner ); upload.Dispose();
	} );

	it( "rechecks queued model identity before claiming a recycled row", async () => {
		const upload = new GpuInstanceUpload( "storage" ),
			{ scene, loads, registry } = Registry( false, upload );
		const queued: ( () => void )[] = [],
			loaded = vi.fn(); registry.Dispatch = run => queued.push( run ); registry.OnGltfLoaded = loaded;
		const mesh = { shape: RendMesh.Gltf as const, rootUrl: "/", sceneFilename: "queued.glb" },
			model = { Root: new Mesh( new BoxGeometry(), new MeshStandardMaterial() ), Animations: [] };
		registry.Spawn( 1, mesh, Pose, undefined, 3 ); await vi.waitFor( () => expect( loads ).toHaveLength( 1 ) ); loads[0]!.resolve( model );
		await vi.waitFor( () => expect( queued ).toHaveLength( 1 ) );
		registry.Spawn( 2, mesh, Pose, undefined, 3 ); registry.ApplyTransformBatch( new Float64Array( [3, 4, 5, 6, 0, 0, 0, 1] ), 1 );
		await vi.waitFor( () => expect( queued ).toHaveLength( 2 ) );
		queued.shift()!(); expect( upload.Materials.Count ).toBe( 0 ); queued.shift()!();
		expect( registry.Describe( 1 ) ).toBeNull(); expect( registry.Describe( 2 )!.Position ).toEqual( [4, 5, 6] );
		expect( loaded.mock.calls ).toEqual( [ [2] ] );
		registry.Spawn( 4, { ...mesh, sceneFilename: "clear.glb" }, Pose, undefined, 4 );
		await vi.waitFor( () => expect( loads ).toHaveLength( 2 ) ); loads[1]!.resolve( model );
		await vi.waitFor( () => expect( queued ).toHaveLength( 1 ) ); registry.Clear(); queued.shift()!();
		expect( scene.StaticBundle.children ).toHaveLength( 0 ); expect( upload.Materials.Count ).toBe( 0 ); expect( loaded ).toHaveBeenCalledTimes( 1 ); upload.Dispose();
	} );

	it.each( [ "no-upload", "unpooled", "no-slot", "animated", "multi-mesh", "object-normal" ] )( "keeps %s models on the scene-owned path", async mode => {
		const upload = new GpuInstanceUpload( "texture" ),
			{ scene, loads, registry } = Registry( false, mode === "no-upload" ? null : upload, mode !== "unpooled" );
		const material = new MeshStandardMaterial(),
			root = new Group().add( new Mesh( new BoxGeometry(), material ) );

		if ( mode === "multi-mesh" ) {
			root.add( new Mesh( new BoxGeometry(), material ) );
		}
		if ( mode === "object-normal" ) {
			material.normalMap = new Texture(); material.normalMapType = ObjectSpaceNormalMap;
		}
		registry.Spawn( 1, { shape: RendMesh.Gltf, rootUrl: "/", sceneFilename: "fallback.glb" }, Pose, undefined, mode === "no-slot" ? -1 : 3 );
		await vi.waitFor( () => expect( loads ).toHaveLength( 1 ) ); loads[0]!.resolve( { Root: root, Animations: mode === "animated" ? [ new AnimationClip() ] : [] } );
		await vi.waitFor( () => expect( scene.Has( 1 ) ).toBe( true ) );
		expect( registry.Describe( 1 ) ).toBeNull(); expect( upload.Materials.Count ).toBe( 0 ); registry.Clear(); upload.Dispose();
	} );

	it.each( [ "occupied-row", "shading" ] )( "cleans a failed static model spawn (%s) without a false ready event", async failure => {
		const upload = new GpuInstanceUpload( "storage" ),
			{ scene, loads, registry } = Registry( true, upload ),
			owner = {};
		const loaded = vi.fn(),
			error = vi.spyOn( Logger, "LogError" ).mockImplementation( () => undefined ); registry.OnGltfLoaded = loaded;
		if ( failure === "occupied-row" ) {
			upload.TakeEntitySlot( 7, owner );
		}
		else {
			vi.spyOn( scene, "Shaded" ).mockImplementationOnce( () => {
				throw new Error( "shading failure" );
			} );
		}
		registry.Spawn( 42, { shape: RendMesh.Gltf, rootUrl: "/", sceneFilename: "failed.glb" }, Pose, undefined, 7 ); Bind( registry, 7 );
		await vi.waitFor( () => expect( loads ).toHaveLength( 1 ) ); loads[0]!.resolve( { Root: new Mesh( new BoxGeometry(), new MeshStandardMaterial() ), Animations: [] } );
		await vi.waitFor( () => expect( error ).toHaveBeenCalled() );
		expect( error.mock.calls[0]![0] ).toContain( "could not spawn" ); expect( loaded ).not.toHaveBeenCalled();
		expect( registry.Describe( 42 ) ).toBeNull(); expect( scene.StaticBundle.children ).toHaveLength( 0 ); expect( upload.Materials.Count ).toBe( 0 );
		expect( registry.CanUsePhysicsPose( 7, 42, 7, 3, 2, 70 ) ).toBe( false );
		if ( failure === "occupied-row" ) {
			expect( () => upload.TakeEntitySlot( 7, {} ) ).toThrow( /already/ );
		}
		else {
			upload.TakeEntitySlot( 7, owner );
		}
		upload.FreeEntitySlot( 7, owner ); registry.Clear(); upload.Dispose();
	} );

	it( "applies direct poses and restores the latest logic pose without another delta", () => {
		const { registry } = Registry( true );
		const { window, Send } = Snapshots();

		registry.Spawn( 42, Box, [-2, 0, 0, 0, 0, 0, 1], undefined, 0 );
		Bind( registry );
		Send( 70, [Record( 0, 1 )] ); Send( 71, [Record( 0, 3 )] );
		window.Retain( 1 );
		registry.ApplyPhysicsPoses( window, 1, 3, 2.5, 70.5 );
		expect( registry.Describe( 42 )!.Position ).toEqual( [2, 0, 0] );
		expect( registry.PhysicsPoseResources ).toMatchObject( { "PhysicsPoses.active": 1, "PhysicsPoses.applied": 1 } );
		// The logic delta is retained independently of the visible direct pose.
		const logic = new Float64Array( [0, -3, 0, 0, 0, 0, 0, 1] );

		registry.ApplyTransformBatch( logic, 1 );
		expect( registry.Describe( 42 )!.Position[0] ).toBe( 2 );
		logic.fill( 999 ); // Its transferred frame buffer is already reusable.
		window.Release( 1 );
		registry.ApplyPhysicsPoses( window, 2, 3, 3, 72 );
		expect( registry.Describe( 42 )!.Position[0] ).toBe( -3 );
		expect( registry.PhysicsPoseResources ).toMatchObject( { "PhysicsPoses.active": 0, "PhysicsPoses.restored": 1 } );
		registry.ApplyPhysicsPoses( window, 3, 0, 3, NaN );
		expect( registry.PhysicsPoseResources["PhysicsPoses.restored"] ).toBe( 1 );
		// A later fully covered frame can resume direct interpolation.
		window.Retain( 4 );
		registry.ApplyPhysicsPoses( window, 4, 3, 2.75, 70.75 );
		expect( registry.Describe( 42 )!.Position[0] ).toBe( 2.5 );
		registry.Clear();
		expect( registry.PhysicsPoseResources["PhysicsPoses.active"] ).toBe( 0 );
	} );

	it( "keeps Blender logic fallback poses when a direct physics lease ends", () => {
		const { registry } = Registry( true, null, true, true );
		const { window, Send } = Snapshots();
		registry.Spawn( 42, Box, [1, 3, 2, 0, 0, 0, 1], undefined, 0 );
		expect( registry.Describe( 42 )!.Position ).toEqual( [1, 3, 2] );
		Bind( registry );
		Send( 70, [[0, 42, 7, 2, 4, 6, 0, 0, 0, 1]], 3, "blender" );
		Send( 71, [[0, 42, 7, 4, 8, 10, 0, 0, 0, 1]], 3, "blender" );
		window.Retain( 1 );
		registry.ApplyPhysicsPoses( window, 1, 3, 2.5, 70.5 );
		expect( registry.Describe( 42 )!.Position ).toEqual( [3, 6, 8] );
		registry.ApplyTransformBatch( Float64Array.of( 0, 9, 7, 5, 0, 0, 0, 1 ), 1 );
		window.Release( 1 );
		registry.ApplyPhysicsPoses( window, 2, 3, 3, 72 );
		expect( registry.Describe( 42 )!.Position ).toEqual( [9, 7, 5] );
	} );

	for ( const directPhysics of [false, true] ) {
		it( `ignores invalid and missing frame slots (direct: ${ directPhysics })`, () => {
			const { registry } = Registry( directPhysics );

			registry.Spawn( 42, Box, Pose, undefined, 0 );
			for ( const slot of [-1, 99, 0.5, 2 ** 32, NaN, Infinity] ) {
				registry.ApplyTransformBatch( new Float64Array( [slot, 9, 0, 0, 0, 0, 0, 1] ), 1 );
			}
			expect( registry.Describe( 42 )!.Position[0] ).toBe( 0 );
			registry.ApplyTransformBatch( new Float64Array( [0, 1, 0, 0, 0, 0, 0, 1] ), 1 );
			expect( registry.Describe( 42 )!.Position[0] ).toBe( 1 );
		} );
	}

	it( "keeps a physics-bound light on logic poses with direct sampling enabled", () => {
		const { registry, scene } = Registry( true );
		const { window, Send } = Snapshots();

		registry.Spawn( 7, { shape: RendMesh.Light, kind: "Point", intensity: 1, range: 2 }, Pose, undefined, 10 );
		Bind( registry, 10, 7 );
		Send( 70, [Record( 10, 9, 7 )] ); Send( 71, [Record( 10, 9, 7 )] ); window.Retain( 1 );
		registry.ApplyTransformBatch( new Float64Array( [10, 1, 0, 0, 0, 0, 0, 1] ), 1 );
		registry.ApplyPhysicsPoses( window, 1, 3, 2.5, 70.5 );
		expect( scene.Lights.Points[0]!.position.x ).toBe( 1 );
		expect( registry.PhysicsPoseResources["PhysicsPoses.active"] ).toBe( 0 );
	} );

	it( "grows fallback storage, preserves active slots, and keeps bare WebGL1 poses", () => {
		const scene = new CsScene();
		const registry = new CsrRegistry( scene, async () => ( {} as CsModels ), false, true );
		const { window, Send } = Snapshots();

		registry.Spawn( 42, Box, [-2, 0, 0, 0, 0, 0, 1], undefined, 0 );
		Bind( registry );
		Send( 70, [Record( 0, 1 )] ); Send( 71, [Record( 0, 3 )] );
		window.Retain( 1 );
		registry.ApplyPhysicsPoses( window, 1, 3, 2.5, 70.5 );
		registry.Spawn( 99, Box, [-5, 0, 0, 0, 0, 0, 1], undefined, 200 );
		registry.ApplyPhysicsPoses( window, 1, 3, 2.5, 70.5 );
		expect( registry.PhysicsPoseResources["PhysicsPoses.active"] ).toBe( 1 );
		window.Release( 1 );
		registry.ApplyPhysicsPoses( window, 2, 3, 3, 72 );
		expect( scene.Scene.children.some( ( child ) => child.position.x === -2 ) ).toBe( true );
		expect( scene.Scene.children.some( ( child ) => child.position.x === -5 ) ).toBe( true );
	} );

	it( "requires the channel and explicit application opt-in", async () => {
		const { registry } = Registry();
		const { window, Send } = Snapshots();

		registry.Spawn( 42, Box, Pose, undefined, 0 ); Bind( registry );
		Send( 70, [Record( 0, 1 )] ); Send( 71, [Record( 0, 3 )] );
		window.Retain( 1 );
		registry.ApplyPhysicsPoses( window, 1, 3, 2.5, 70.5 );
		expect( registry.Describe( 42 )!.Position[0] ).toBe( 0 );
		const { Make } = Three();
		const part = await Part.Create( Init( { physicsPort: {} as MessagePort } ), { Make } );

		part.Registry.Spawn( 42, Box, Pose, undefined, 0 ); Bind( part.Registry );
		part.Registry.ApplyPhysicsPoses( window, 1, 3, 2.5, 70.5 );
		expect( part.Registry.Describe( 42 )!.Position[0] ).toBe( 0 );
		const apply = await Part.Create( Init( { physicsPort: {} as MessagePort, applyPhysicsPoses: true } ), { Make } );

		apply.Registry.Spawn( 42, Box, Pose, undefined, 0 ); Bind( apply.Registry );
		apply.Registry.ApplyPhysicsPoses( window, 1, 3, 2.5, 70.5 );
		expect( apply.Registry.Describe( 42 )!.Position[0] ).toBe( 2 );
	} );

	it( "rejects early logical/raw time, missing endpoints and foreign bindings", () => {
		const { registry } = Registry( true );
		const { window, Send } = Snapshots();

		registry.Spawn( 42, Box, [-2, 0, 0, 0, 0, 0, 1], undefined, 0 );
		Bind( registry, 0, 42, 7, 3, 71, 2 );
		Send( 70, [Record( 0, 1 )] ); Send( 71, [Record( 0, 3 )] );
		window.Retain( 1 );
		registry.ApplyPhysicsPoses( window, 1, 3, 2.5, 70.5 ); // Lower endpoint before firstRaw.
		expect( registry.Describe( 42 )!.Position[0] ).toBe( -2 );
		registry.ApplyPhysicsPoses( window, 1, 3, 1.9, 71 ); // First logical pose not accepted.
		expect( registry.Describe( 42 )!.Position[0] ).toBe( -2 );
		registry.ApplyPhysicsPoses( window, 1, 3, 2, 71 );
		expect( registry.Describe( 42 )!.Position[0] ).toBe( 3 );
		registry.ApplyPhysicsPoses( window, 1, 2, 2, 71 ); // Foreign world restores.
		expect( registry.Describe( 42 )!.Position[0] ).toBe( -2 );
		window.Release( 1 );
		Send( 72, [] ); window.Retain( 2 );
		registry.ApplyPhysicsPoses( window, 2, 3, 3, 71.5 );
		expect( registry.Describe( 42 )!.Position[0] ).toBe( -2 );
		Bind( registry, 0, 99 );
		registry.ApplyPhysicsPoses( window, 2, 3, 3, 71 );
		expect( registry.Describe( 42 )!.Position[0] ).toBe( -2 );
	} );

	it( "teleport and interpolation cancellation restore before a zero-delta frame", () => {
		const { registry } = Registry( true );
		const { window, Send } = Snapshots();

		registry.Spawn( 42, Box, [-2, 0, 0, 0, 0, 0, 1], undefined, 0 );
		Bind( registry );
		Send( 70, [Record( 0, 1 )] ); Send( 71, [Record( 0, 3 )] ); window.Retain( 1 );
		registry.ApplyPhysicsPoses( window, 1, 3, 2.5, 70.5 );
		Bind( registry, 0, 42, 8, 0, -1, -1 );
		expect( registry.Describe( 42 )!.Position[0] ).toBe( -2 );
		registry.ApplyPhysicsPoses( window, 1, 3, 3, 71 );
		expect( registry.Describe( 42 )!.Position[0] ).toBe( -2 );
		window.Release( 1 );
		Send( 72, [Record( 0, 10, 42, 8 )] ); Send( 73, [Record( 0, 12, 42, 8 )] );
		Bind( registry, 0, 42, 8, 3, 72, 3 ); window.Retain( 2 );
		registry.ApplyPhysicsPoses( window, 2, 3, 3.5, 72.5 );
		expect( registry.Describe( 42 )!.Position[0] ).toBe( 11 );
		Bind( registry, 0, 42, 8, 3, 72, 3, 0 );
		expect( registry.Describe( 42 )!.Position[0] ).toBe( -2 );
		Bind( registry, 0, 42, 8, 3, 72, 3 );
		registry.ApplyPhysicsPoses( window, 2, 3, 3.5, 72.5 );
		expect( registry.Describe( 42 )!.Position[0] ).toBe( 11 );
	} );

	it( "reset and failure fall back, while sleeping complete poses stay usable", () => {
		const { registry } = Registry( true );
		const { window, Send, Reset, Fail } = Snapshots();

		registry.Spawn( 42, Box, [-2, 0, 0, 0, 0, 0, 1], undefined, 0 ); Bind( registry );
		Send( 70, [Record( 0, 2 )] ); Send( 71, [Record( 0, 2 )] ); window.Retain( 1 );
		registry.ApplyPhysicsPoses( window, 1, 3, 2.5, 70.5 );
		expect( registry.Describe( 42 )!.Position[0] ).toBe( 2 );
		Fail(); registry.ApplyPhysicsPoses( window, 1, 3, 2.5, 70.5 );
		expect( registry.Describe( 42 )!.Position[0] ).toBe( -2 );
		Reset( 4 ); Bind( registry, 0, 42, 7, 4, 0, 0 );
		Send( 0, [Record( 0, 4 )], 4 ); Send( 1, [Record( 0, 4 )], 4 ); window.Retain( 2 );
		registry.ApplyPhysicsPoses( window, 2, 4, 0.5, 0.5 );
		expect( registry.Describe( 42 )!.Position[0] ).toBe( 4 );
		Reset( 5 ); registry.ApplyPhysicsPoses( window, 2, 4, 0.5, 0.5 );
		expect( registry.Describe( 42 )!.Position[0] ).toBe( -2 );
	} );

	it( "deletion and slot reuse cannot apply an old body's pose or fallback", () => {
		const { registry } = Registry( true );
		const { window, Send } = Snapshots();

		registry.Spawn( 42, Box, [-2, 0, 0, 0, 0, 0, 1], undefined, 0 ); Bind( registry );
		Send( 70, [Record( 0, 1 )] ); Send( 71, [Record( 0, 3 )] ); window.Retain( 1 );
		registry.ApplyPhysicsPoses( window, 1, 3, 2.5, 70.5 );
		registry.Spawn( 99, Box, [-5, 0, 0, 0, 0, 0, 1], undefined, 0 );
		expect( registry.PhysicsPoseResources["PhysicsPoses.active"] ).toBe( 0 );
		registry.ApplyPhysicsPoses( window, 1, 3, 2.5, 70.5 );
		expect( registry.Describe( 99 )!.Position[0] ).toBe( -5 );
		Bind( registry, 0, 99, 8 );
		registry.Remove( 42 ); registry.ApplyPhysicsPoses( window, 1, 3, 2.5, 70.5 );
		expect( registry.Describe( 99 )!.Position[0] ).toBe( -5 );
		registry.Remove( 99 ); registry.ApplyPhysicsPoses( window, 1, 3, 2.5, 70.5 );
		expect( registry.Describe( 99 ) ).toBeNull();
	} );

	it( "a late glTF uses the newest logic fallback, then direct poses and restoration", async () => {
		const { registry, scene, loads } = Registry( true );
		const { window, Send } = Snapshots();
		const mesh = { shape: RendMesh.Gltf as const, rootUrl: "/", sceneFilename: "slow.glb" };

		registry.Spawn( 42, mesh, [-2, 0, 0, 0, 0, 0, 1], undefined, 0 ); Bind( registry );
		Send( 70, [Record( 0, 1 )] ); Send( 71, [Record( 0, 3 )] ); window.Retain( 1 );
		registry.ApplyPhysicsPoses( window, 1, 3, 2.5, 70.5 );
		expect( registry.PhysicsPoseResources["PhysicsPoses.applied"] ).toBe( 0 );
		registry.ApplyTransformBatch( new Float64Array( [0, -3, 0, 0, 0, 0, 0, 1] ), 1 );
		await vi.waitFor( () => expect( loads ).toHaveLength( 1 ) );
		loads[0]!.resolve( { Root: new Group().add( new Mesh( new BoxGeometry() ) ), Animations: [] } );
		await vi.waitFor( () => expect( scene.Has( 42 ) ).toBe( true ) );
		const model = scene.Scene.children.find( ( child ) => child.position.x === -3 )!;

		expect( model ).toBeDefined();
		registry.ApplyPhysicsPoses( window, 1, 3, 2.5, 70.5 );
		expect( model.position.x ).toBe( 2 );
		window.Release( 1 ); registry.ApplyPhysicsPoses( window, 2, 0, 3, NaN );
		expect( model.position.x ).toBe( -3 );
	} );

	it( "authorizes only the ready mesh for a bound slot and version", () => {
		const { scene, registry } = Registry();
		const bind = ( id = 42, version = 7, epoch = 3, enabled = 1 ): void => {
			registry.BindPhysicsPoses( new Float64Array( [0, id, version, epoch, 70, 2, enabled] ), 1 );
		};
		const ready = ( id = 42, version = 7 ): boolean => registry.CanUsePhysicsPose( 0, id, version, 3, 2.5, 70.5 );
		const box = { shape: RendMesh.Box as const, size: [1, 1, 1] as [number, number, number] };

		bind(); // Body may confirm before a mesh exists.
		expect( ready() ).toBe( false );
		registry.Spawn( 42, box, Pose, undefined, 0 );
		expect( ready() ).toBe( true );
		expect( registry.PhysicsPoseResources ).toMatchObject( { "PhysicsBindings.confirmed": 1, "PhysicsBindings.ready": 1 } );
		bind( 42, 8, 0 );
		expect( ready() ).toBe( false );
		expect( ready( 42, 8 ) ).toBe( false );
		expect( registry.PhysicsPoseResources ).toMatchObject( { "PhysicsBindings.confirmed": 0, "PhysicsBindings.ready": 0 } );
		bind( 42, 8 );
		expect( ready( 42, 8 ) ).toBe( true );
		bind( 42, 8, 3, 0 );
		expect( ready( 42, 8 ) ).toBe( false );
		bind( 42, 8 );
		registry.Spawn( 99, box, Pose, undefined, 0 ); // Reuse without an old remove.
		expect( registry.Describe( 42 ) ).toBeNull();
		expect( ready( 42, 8 ) ).toBe( false );
		expect( ready( 99, 8 ) ).toBe( false );
		expect( registry.PhysicsPoseResources["PhysicsBindings.ready"] ).toBe( 0 );
		bind( 99, 9 );
		registry.Remove( 42 ); // An old removal cannot unbind the new occupant.
		expect( ready( 99, 9 ) ).toBe( true );
		registry.Remove( 99 );
		expect( ready( 99, 9 ) ).toBe( false );
		registry.Spawn( 99, box, Pose, undefined, 5 ); // Mesh moved to another slot.
		expect( registry.CanUsePhysicsPose( 5, 99, 9, 3, 2.5, 70.5 ) ).toBe( false );
		registry.Spawn( 99, { shape: RendMesh.Light, kind: "Point", intensity: 1, range: 1 }, Pose, undefined, 0 );
		expect( ready( 99, 9 ) ).toBe( false );
		expect( scene.Lights.Count ).toBe( 1 );
		registry.Clear();
		expect( registry.PhysicsPoseResources ).toMatchObject( { "PhysicsBindings.confirmed": 0, "PhysicsBindings.ready": 0 } );
		registry.Spawn( 99, box, Pose, undefined, 0 );
		expect( ready( 99, 9 ) ).toBe( false );
	} );

	it( "queued glTF completions obey backend order and recheck identity after a clear", async () => {
		const { scene, loads, registry } = Registry();
		const queued: ( () => void )[] = [];
		const loaded = vi.fn();
		const model = { Root: new Group().add( new Mesh( new BoxGeometry() ) ), Animations: [] };

		registry.Dispatch = ( run ) => queued.push( run );
		registry.OnGltfLoaded = loaded;
		registry.Spawn( 1, { shape: RendMesh.Gltf, rootUrl: "/", sceneFilename: "one.glb" }, Pose );
		await vi.waitFor( () => expect( loads ).toHaveLength( 1 ) );
		loads[0]!.resolve( model );
		await vi.waitFor( () => expect( queued ).toHaveLength( 1 ) );
		expect( scene.Has( 1 ) ).toBe( false );
		queued.shift()!();
		expect( scene.Has( 1 ) ).toBe( true );
		expect( loaded ).toHaveBeenLastCalledWith( 1 );
		registry.Spawn( 2, { shape: RendMesh.Gltf, rootUrl: "/", sceneFilename: "two.glb" }, Pose );
		await vi.waitFor( () => expect( loads ).toHaveLength( 2 ) );
		loads[1]!.resolve( model );
		await vi.waitFor( () => expect( queued ).toHaveLength( 1 ) );
		registry.Clear();
		queued.shift()!();
		expect( scene.Has( 2 ) ).toBe( false );
		expect( loaded ).toHaveBeenCalledTimes( 1 );
	} );

	it( "prepares a model without drawing and shares it with later spawns", async () => {
		const { scene, loads, registry } = Registry();
		const prepared = registry.PrepareModel( "/prepared.glb" );
		const duplicate = registry.PrepareModel( "/prepared.glb" );
		const model = { Root: new Group().add( new Mesh( new BoxGeometry() ) ), Animations: [] };

		expect( duplicate ).toBe( prepared );
		await vi.waitFor( () => expect( loads ).toHaveLength( 1 ) );
		expect( scene.Has( 71 ) ).toBe( false );
		loads[0]!.resolve( model );
		await expect( prepared ).resolves.toBe( model );
		registry.Spawn( 71, { shape: RendMesh.Gltf, rootUrl: "/", sceneFilename: "prepared.glb" }, Pose );
		await vi.waitFor( () => expect( scene.Has( 71 ) ).toBe( true ) );
		expect( loads ).toHaveLength( 1 );
		registry.Clear();
	} );

	it( "allows a failed prepared model to load again", async () => {
		const { loads, registry } = Registry();
		const first = registry.PrepareModel( "/retry.glb" );
		const rejected = expect( first ).rejects.toThrow( "offline" );

		await vi.waitFor( () => expect( loads ).toHaveLength( 1 ) );
		loads[0]!.reject( new Error( "offline" ) );
		await rejected;
		const retry = registry.PrepareModel( "/retry.glb" );

		await vi.waitFor( () => expect( loads ).toHaveLength( 2 ) );
		const model = { Root: new Group(), Animations: [] };

		loads[1]!.resolve( model );
		await expect( retry ).resolves.toBe( model );
	} );

	it( "a delayed model starts at the newest fallback pose and binds only when ready", async () => {
		const { scene, loads, registry } = Registry();
		const mesh = { shape: RendMesh.Gltf as const, rootUrl: "/", sceneFilename: "slow.glb" };
		const model = { Root: new Group().add( new Mesh( new BoxGeometry() ) ), Animations: [] };
		const ready = (): boolean => registry.CanUsePhysicsPose( 0, 42, 7, 3, 2, 70 );

		registry.Spawn( 42, mesh, Pose, undefined, 0 );
		registry.BindPhysicsPoses( new Float64Array( [0, 42, 7, 3, 70, 2, 1] ), 1 );
		expect( ready() ).toBe( false );
		registry.ApplyTransformBatch( new Float64Array( [0, 1, 2, 3, 0, 0, 0, 1] ), 1 );
		registry.ApplyTransformBatch( new Float64Array( [0, 9, 8, 7, 0, 0, 1, 0] ), 1 );
		await vi.waitFor( () => expect( loads ).toHaveLength( 1 ) );
		loads[0]!.resolve( model );
		await vi.waitFor( () => expect( scene.Has( 42 ) ).toBe( true ) );
		expect( ready() ).toBe( true );
		expect( scene.Scene.children.find( ( child ) => child.position.x === 9 )?.position.toArray() ).toEqual( [9, 8, 7] );
		expect( Pose ).toEqual( [0, 0, 0, 0, 0, 0, 1] );

		registry.Spawn( 42, { ...mesh, sceneFilename: "later.glb" }, Pose, undefined, 0 );
		await vi.waitFor( () => expect( loads ).toHaveLength( 2 ) );
		registry.Spawn( 99, { shape: RendMesh.Sphere, diameter: 1 }, Pose, undefined, 0 );
		loads[1]!.resolve( model );
		await Promise.resolve();
		expect( scene.Has( 42 ) ).toBe( false );
		expect( registry.Describe( 99 ) ).not.toBeNull();
		expect( ready() ).toBe( false );
	} );

	it( "a light entity: the scene's point or spot light, moving with its pose, shown, coloured, gone with it or the scene", () => {
		const { scene, registry } = Registry();

		registry.Spawn( 1, { shape: RendMesh.Light, kind: "Point", intensity: 5, range: 4 }, [ 1, 2, 3, 0, 0, 0, 1 ], undefined, 1 );
		registry.Spawn( 2, { shape: RendMesh.Light, kind: "Spot", intensity: 5, range: 4, angle: 0.3, penumbra: 0.1 }, Pose, [ 1, 0, 0 ], 2 );
		registry.Spawn( 3, { shape: RendMesh.Light, kind: "Spot", intensity: 5, range: 4 }, Pose, undefined, 3 );
		expect( scene.Lights.Count ).toBe( 3 );
		expect( scene.Lights.Points[0]!.position.toArray() ).toEqual( [ 1, 2, 3 ] );
		const buffer = new Float64Array( [ 1, 4, 5, 6, 0, 0, 0, 1 ] );

		registry.ApplyTransformBatch( buffer, 1 );
		expect( scene.Lights.Points[0]!.position.toArray() ).toEqual( [ 4, 5, 6 ] );
		registry.SetVisible( 1, false );
		expect( scene.Lights.Points[0]!.visible ).toBe( false );
		registry.SetColor( 1, [ 0, 1, 0 ] );
		expect( scene.Lights.Points[0]!.color.g ).toBeCloseTo( 1 );
		registry.Remove( 1 );
		expect( scene.Lights.Count ).toBe( 2 );
		registry.Clear();
		expect( scene.Lights.Count ).toBe( 0 );
	} );

	it( "are made by the render worker's part: a scene and the registry on it", async () => {
		const { three, Make } = Three();
		const { Scene: scene, Registry: registry } = await Part.Create( Init(), { Make } );

		expect( registry ).toBeInstanceOf( CsrRegistry );
		expect( scene.Csr.BeforeRender ).toHaveLength( 1 );
		// the model loaders, on the scene's renderer (they ask it what the GPU takes: a stand-in can't say)
		await expect( scene.Models() ).rejects.toThrow( /has/ );
		const error = vi.spyOn( Logger, "LogError" ).mockImplementation( () => undefined );

		registry.Spawn( 1, { shape: RendMesh.Gltf, rootUrl: "/", sceneFilename: "a.glb" }, Pose, undefined, 1 );
		await vi.waitFor( () => expect( error ).toHaveBeenCalled() );
		// an entity of the scene's own: compiled by the renderer
		registry.Spawn( 2, { shape: RendMesh.Triangles, vertices: [ 0, 0, 0, 1, 0, 0, 0, 0, 1 ] }, Pose );
		await vi.waitFor( () => expect( three.compileAsync ).toHaveBeenCalled() );
		registry.Spawn( 3, { shape: RendMesh.Box, size: [ 1, 1, 1 ] }, Pose, [ 1, 0, 0 ], 3 );
		scene.Csr.BeforeRender.forEach( ( before ) => before() );
		expect( scene.InstanceUpload!.Kind ).toBe( "texture" );
		expect( scene.InstanceUpload!.Texture ).not.toBeNull();
		expect( scene.InstanceUpload!.Table.Dirty() ).toBeNull();
		const pooled = scene.Csr.StaticBundle.children.find( ( child ) => child instanceof InstancedMesh );

		expect( ( pooled!.material as { positionNode?: unknown; } ).positionNode ).toBeTruthy();
	} );

	it( "keeps WebGL1 instance matrices without the table's unsupported integer varyings", () => {
		const scene = new CsrWorkerScene( { Backend: "WebGL1", Timer: null } as never, Init().canvas, () => undefined );
		const registry = new CsrRegistry( scene.Csr, async () => ( {} as CsModels ), true, false, scene.InstanceUpload );

		expect( scene.InstanceUpload ).toBeNull();
		registry.Spawn( 1, Box, Pose, [ 1, 0, 0 ], 0 );
		scene.Csr.BeforeRender.forEach( ( before ) => before() );
		const pool = scene.Csr.StaticBundle.children.find( ( child ) => child instanceof InstancedMesh ) as InstancedMesh;
		const shaders = GenerateGlsl1( pool, scene.Csr.Scene, scene.Csr.Camera );

		expect( shaders.Vertex ).toContain( "attribute" );
		expect( shaders.Fragment ).not.toMatch( /varying\s+(?:int|uint)/ );
		expect( registry.Describe( 1 )!.Position ).toEqual( [ 0, 0, 0 ] );
	} );

	it( "can submit every pool as one WebGPU draw", async () => {
		const { Make } = Three();
		const { Scene: scene, Registry: registry } = await Part.Create( Init(), { Make } );
		const bare = Registry();

		bare.registry.UseBatch( true );
		registry.UseBatch( false );
		registry.UseBatch( true );
		registry.UseBatch( true );
		registry.Spawn( 1, { shape: RendMesh.Box, size: [ 1, 1, 1 ] }, Pose, [ 1, 0, 0 ], 1 );
		scene.Csr.BeforeRender.forEach( ( before ) => before() );
		const batch = scene.Csr.Scene.children.find( ( child ) => child.renderOrder === 100000 );
		const pool = scene.Csr.StaticBundle.children[0];

		expect( batch ).toBeDefined();
		expect( ( pool!.userData as { cseCovered?: boolean; } ).cseCovered ).toBe( true );
		expect( scene.WantsBatch() ).toBe( false );
	} );

	it( "primitives: one pool of instances per shape and size, posed, coloured, hidden, moved", () => {
		const { scene, registry } = Registry();

		registry.Spawn( 1, { shape: RendMesh.Box, size: [ 1, 1, 1 ] }, Pose, [ 1, 0, 0 ], 1 );
		registry.Spawn( 2, { shape: RendMesh.Box, size: [ 1, 1, 1 ] }, [ 2, 0, 0, 0, 0, 0, 1 ], undefined, 2 );
		registry.Spawn( 3, { shape: RendMesh.Sphere, diameter: 1 }, Pose, undefined, 3 );
		registry.Spawn( 4, { shape: RendMesh.Capsule, radius: 0.5, height: 2 }, Pose, undefined, 4 );
		registry.Spawn( 5, { shape: RendMesh.Cylinder, diameter: 1, height: 1 }, Pose, undefined, 5 );
		const pools = scene.StaticBundle.children.filter( ( c ) => c instanceof InstancedMesh );

		expect( pools ).toHaveLength( 4 );
		expect( registry.Describe( 2 ) ).toEqual( { Position: [ 2, 0, 0 ], Rotation: [ 0, 0, 0, 1 ], Color: [ 0.75, 0.78, 0.82 ], Visible: true, Batched: true } );
		// a frame's poses: id, then position and rotation, eight numbers each (99: gone)
		registry.ApplyTransformBatch( new Float64Array( [ 1, 5, 6, 7, 0, 0, 0, 1, 99, 0, 0, 0, 0, 0, 0, 1 ] ), 2 );
		registry.SetVisible( 2, false );
		registry.SetColor( 1, [ 0, 0, 1 ] );
		expect( registry.Describe( 1 ) ).toMatchObject( { Position: [ 5, 6, 7 ], Color: [ 0, 0, 1 ] } );
		expect( registry.Describe( 2 )!.Visible ).toBe( false );
		// the first goes: the second takes its slot
		registry.Remove( 1 );
		registry.Remove( 99 );
		expect( registry.Describe( 2 ) ).toMatchObject( { Position: [ 2, 0, 0 ], Visible: false } );
		registry.Remove( 2 );
		// before a frame, what changed goes to the GPU and the bundle
		const bundle = scene.StaticBundle.version;

		scene.BeforeRender.forEach( ( before ) => before() );
		expect( scene.StaticBundle.version ).toBe( bundle + 1 );
		scene.BeforeRender.forEach( ( before ) => before() );
		// recorded again: a frozen WebGPU bundle drops the pools
		expect( scene.StaticBundle.version ).toBe( bundle + 2 );
		expect( ( pools[0] as InstancedMesh ).count ).toBe( 0 );
		expect( scene.Commands.Count ).toBe( 3 );
		expect( scene.Commands.Offsets[1] ).toBeGreaterThan(
			scene.Commands.Offsets[0]!,
		);
		expect( pools.map( ( mesh ) => mesh.renderOrder ).sort() )
			.toEqual( [ 0, 1, 2, 3 ] );
		expect( registry.Describe( 7 ) ).toBeNull();
		registry.Clear();
		expect( scene.Scene.children.filter( ( c ) => c instanceof InstancedMesh ) ).toEqual( [] );
	} );

	it( "without instancing (bare WebGL1): a mesh of its own for each primitive", async () => {
		const { Make } = Three();
		const { Scene: worker } = await Part.Create( Init(), { Make } );
		const scene = new CsScene();
		const registry = new CsrRegistry( scene, async () => ( {} as CsModels ), false );

		expect( worker.Instancing ).toBe( true );
		registry.Spawn( 1, { shape: RendMesh.Box, size: [ 1, 1, 1 ] }, Pose, [ 1, 0, 0 ], 1 );
		registry.Spawn( 2, { shape: RendMesh.Sphere, diameter: 1 }, Pose, undefined, 2 );
		expect( [ scene.Count, scene.Scene.children.some( ( c ) => c instanceof InstancedMesh ) ] ).toEqual( [ 2, false ] );
		registry.ApplyTransformBatch( new Float64Array( [ 1, 4, 0, 0, 0, 0, 0, 1 ] ), 1 );
		expect( scene.Scene.children.find( ( c ) => c.position.x === 4 ) ).toBeDefined();
		registry.Remove( 1 );
		expect( scene.Has( 1 ) ).toBe( false );
		// spawned without a slot: frames can't name it (slot 7 is no one's), it
		// goes all the same
		registry.Spawn( 7, { shape: RendMesh.Box, size: [ 1, 1, 1 ] }, Pose );
		registry.ApplyTransformBatch( new Float64Array( [ 7, 8, 0, 0, 0, 0, 0, 1 ] ), 1 );
		expect( scene.Scene.children.some( ( c ) => c.position.x === 8 ) ).toBe( false );
		registry.Remove( 7 );
		expect( scene.Has( 7 ) ).toBe( false );
	} );

	it( "a triangle soup: an entity of its own, both sides drawn when coloured", () => {
		const { scene, registry } = Registry();
		const triangle = [ 0, 0, 0, 1, 0, 0, 0, 0, 1 ];

		registry.Spawn( 1, { shape: RendMesh.Triangles, vertices: triangle }, Pose, [ 1, 0, 0 ], 1 );
		registry.Spawn( 2, { shape: RendMesh.Triangles, vertices: triangle }, Pose, undefined, 2 );
		const [ coloured, plain ] = scene.Scene.children.filter( ( c ) => c instanceof Mesh && !( c instanceof InstancedMesh ) ) as Mesh[];

		expect( [ ( coloured!.material as MeshLambertNodeMaterial ).side, ( plain!.material as MeshLambertNodeMaterial ).side ] ).toEqual( [ DoubleSide, FrontSide ] );
		registry.ApplyTransformBatch( new Float64Array( [ 1, 3, 0, 0, 0, 0, 0, 1 ] ), 1 );
		registry.SetVisible( 1, false );
		registry.SetColor( 2, [ 0, 1, 0 ] );
		expect( [ coloured!.position.x, coloured!.visible, ( plain!.material as MeshLambertNodeMaterial ).color.g ] ).toEqual( [ 3, false, 1 ] );
		registry.Remove( 1 );
		expect( scene.Has( 1 ) ).toBe( false );
	} );

	it( "glTF models: loaded once per address, a copy each; told when one is in; not drawn if gone meanwhile", async () => {
		const { scene, loads, MakeModels, registry } = Registry();
		const loaded = vi.fn();
		const error = vi.spyOn( Logger, "LogError" ).mockImplementation( () => undefined );
		const model = { Root: new Group().add( new Mesh( new BoxGeometry() ) ), Animations: [] };

		registry.OnGltfLoaded = loaded;
		registry.Spawn( 1, { shape: RendMesh.Gltf, rootUrl: "/m/", sceneFilename: "a.glb" }, [ 1, 2, 3, 0, 0, 0, 1 ], undefined, 1 );
		registry.Spawn( 2, { shape: RendMesh.Gltf, rootUrl: "/m/", sceneFilename: "a.glb" }, Pose, undefined, 2 );
		registry.Spawn( 3, { shape: RendMesh.Gltf, rootUrl: "/m/", sceneFilename: "a.glb" }, Pose, undefined, 3 );
		registry.Spawn( 4, { shape: RendMesh.Gltf, rootUrl: "/m/", sceneFilename: "bad.glb" }, Pose, undefined, 4 );
		// 2 is gone, 3 spawned again as a box, before the model is in
		registry.Remove( 2 );
		registry.Spawn( 3, { shape: RendMesh.Box, size: [ 1, 1, 1 ] }, Pose, undefined, 3 );
		await vi.waitFor( () => expect( loads ).toHaveLength( 2 ) );
		expect( [ MakeModels.mock.calls.length, loads.map( ( l ) => l.url ) ] ).toEqual( [ 1, [ "/m/a.glb", "/m/bad.glb" ] ] );
		loads[0]!.resolve( model );
		loads[1]!.reject( new Error( "404" ) );
		await vi.waitFor( () => expect( loaded ).toHaveBeenCalledWith( 1 ) );
		expect( [ loaded.mock.calls.length, scene.Has( 1 ), scene.Has( 2 ), error.mock.calls[0]![0] ] ).toEqual( [ 1, true, false, "[CSRender] the model /m/a.glb did not load: 404".replace( "a.glb", "bad.glb" ) ] );
		registry.ApplyTransformBatch( new Float64Array( [ 1, 9, 0, 0, 0, 0, 0, 1 ] ), 1 );
		expect( scene.Scene.children.find( ( c ) => c.position.x === 9 ) ).toBeDefined();
		// without a callback, still drawn
		delete registry.OnGltfLoaded;
		registry.Spawn( 5, { shape: RendMesh.Gltf, rootUrl: "/m/", sceneFilename: "a.glb" }, Pose, undefined, 5 );
		await vi.waitFor( () => expect( scene.Has( 5 ) ).toBe( true ) );
		registry.Remove( 1 );
		expect( scene.Has( 1 ) ).toBe( false );
	} );
} );


it( "releases probe atlases on scene clear and discards late loads", async () => {
	const scene = new CsrWorkerScene( { Backend: "WebGL1", Timer: null } as never, Init().canvas, () => undefined );
	const bind = vi.spyOn( scene.Csr, "SetProbeLighting" );
	const source = {
		manifestUrl: "/room.cselight",
		expected: { solver: "raster", quality: "Preview" as const,
			hashes: { geometry: "", materials: "", lights: "", uv: "", settings: "" } },
	};
	const field = { size: [1, 1, 1] as const, band: 1 as const, origin: new Vector3(), spacing: new Vector3( 1, 1, 1 ) };
	const atlas = new DataTexture();
	const depth = new DataTexture();
	const disposeDepth = vi.spyOn( depth, "dispose" );
	const withDepth = { ...field, visibility: { atlas: depth, far: 8 } };
	const dispose = vi.spyOn( atlas, "dispose" );
	scene.LoadProbeLighting = async () => ( { atlas, field: withDepth } );
	scene.SetProbeLighting( source );
	await Promise.resolve();
	expect( bind ).toHaveBeenLastCalledWith( { atlas, field: withDepth } );
	scene.SetProbeLighting();
	expect( dispose ).toHaveBeenCalledOnce();
	expect( disposeDepth ).toHaveBeenCalledOnce();

	const late = new DataTexture();
	const disposeLate = vi.spyOn( late, "dispose" );
	scene.LoadProbeLighting = async () => ( { atlas: late, field } );
	scene.SetProbeLighting( source );
	scene.SetProbeLighting();
	await Promise.resolve();
	expect( disposeLate ).toHaveBeenCalledOnce();
	expect( bind ).toHaveBeenLastCalledWith( undefined );
} );

it( "releases rejected probe atlases and ignores failure after cancellation", async () => {
	const scene = new CsrWorkerScene( { Backend: "WebGL1", Timer: null } as never, Init().canvas, () => undefined );
	const registry = new CsrRegistry( scene.Csr, async () => ( {} as CsModels ), false );
	registry.Spawn( 1, { shape: RendMesh.Box, size: [1, 1, 1] }, [0, 0, 0, 0, 0, 0, 1] );
	const source = {
		manifestUrl: "/room.cselight",
		expected: { solver: "raster", quality: "Preview" as const,
			hashes: { geometry: "", materials: "", lights: "", uv: "", settings: "" } },
	};
	const atlas = new DataTexture();
	const depth = new DataTexture();
	const dispose = vi.spyOn( atlas, "dispose" );
	const disposeDepth = vi.spyOn( depth, "dispose" );
	const warn = vi.spyOn( console, "warn" ).mockImplementation( () => undefined );

	try {
		scene.LoadProbeLighting = async () => ( {
			atlas,
			field: {
				size: [1, 1, 1], band: 1, origin: new Vector3(), spacing: new Vector3( 0, 1, 1 ),
				visibility: { atlas: depth, far: 8 },
			},
		} );
		scene.SetProbeLighting( source );
		await vi.waitFor( () => expect( warn ).toHaveBeenCalledExactlyOnceWith(
			"Baked probe field failed to load", new RangeError( "Probe spacing must be finite and positive" ),
		) );
		expect( dispose ).toHaveBeenCalledOnce();
		expect( disposeDepth ).toHaveBeenCalledOnce();
		scene.SetProbeLighting();
		expect( dispose ).toHaveBeenCalledOnce();

		scene.LoadProbeLighting = ( _, signal ) => new Promise(
			( _, reject ) => signal.addEventListener( "abort", () => {
				reject( new Error( "Cancelled load" ) );
			}, { once: true } ),
		);
		scene.SetProbeLighting( source );
		scene.SetProbeLighting();
		await new Promise( resolve => setTimeout( resolve, 0 ) );
		expect( warn ).toHaveBeenCalledOnce();
	} finally {
		scene.SetProbeLighting();
		registry.Clear();
		warn.mockRestore();
	}
} );
