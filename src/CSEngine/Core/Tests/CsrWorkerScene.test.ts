/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, describe, expect, it, vi } from "vitest";
import type { RendererLike } from "@cse/render";
import { CsrRegistry, CsrWorkerScene } from "../Source/Modules/CSRender/CsrWorkerScene";
import { Part } from "../Source/Modules/CSRender/RenderPart";
import { BoxGeometry, DoubleSide, FrontSide, Group, InstancedMesh, Mesh, type MeshLambertNodeMaterial } from "three/webgpu";
import { CsScene, type CsModel, type CsModels } from "@cse/render";
import { Logger } from "../Source/Logging/Logger";
import { Trace } from "../Source/Engine/Diagnostics/Trace";
import { RendMesh, RenderMsg } from "../Source/Workers/Common/CommonEnums";

afterEach( () => {
	vi.useRealTimers();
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
	it( "starts on the page's canvas with what it asked for, and is sized", async () => {
		const { three, Make } = Three();
		const scene = await CsrWorkerScene.Create( Init( { gpu: "webgl2", antialias: "msaa", gl1Bare: true } ), { Make } );

		expect( three.setSize ).toHaveBeenCalledWith( 800, 450, false );
		expect( scene.Csr.Camera.aspect ).toBeCloseTo( 800 / 450 );
		expect( scene.GpuInfo ).toEqual( { renderer: "CSRender (WebGL2)", gpu: "", width: 1600, height: 900 } );
		scene.SetClearColor( 1, 0, 0 );
		scene.PoseCamera( { transform: [ 1, 2, 3, 0, 0, 0, 1 ], fov: Math.PI / 3 } );
		expect( scene.Csr.Camera.position.toArray() ).toEqual( [ 1, 2, 3 ] );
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
		await vi.waitFor( () => expect( ( scene as unknown as { _gpuStarts: Map<number, number>; } )._gpuStarts.size ).toBe( 0 ) );
		scene.MeasureGpu( false );
		const asked = renderer.GpuFrames.mock.calls.length;

		Draw( 40 );
		expect( renderer.GpuFrames.mock.calls.length ).toBe( asked );
		span.mockRestore();
	} );

	it( "uncapped, draws only what is new, and waits while the GPU has four frames", async () => {
		const { three, Make } = Three();
		const scene = await CsrWorkerScene.Create( Init(), { Make } );
		const renderer = ( scene as unknown as { _renderer: { GpuBusy: ( max: number ) => boolean; }; } )._renderer;
		const busy = vi.spyOn( renderer, "GpuBusy" ).mockReturnValue( false );
		let fresh = true;

		scene.Uncap();
		scene.RunRenderLoop( () => {
			const was = fresh;
			fresh = false;
			return was;
		} );
		await vi.waitFor( () => expect( three.render ).toHaveBeenCalledTimes( 1 ) );
		// nothing new: asleep; woken: drawn again
		await new Promise( ( done ) => setTimeout( done, 20 ) );
		expect( three.render ).toHaveBeenCalledTimes( 1 );
		scene.Wake();
		await vi.waitFor( () => expect( three.render ).toHaveBeenCalledTimes( 2 ) );
		// the GPU busy: asked again at once, then every millisecond, then drawn
		busy.mockReturnValue( true );
		let now = 1000;
		const clock = vi.spyOn( performance, "now" ).mockImplementation( () => ( now += 0.2 ) );

		scene.Wake();
		await new Promise( ( done ) => setTimeout( done, 20 ) );
		expect( three.render ).toHaveBeenCalledTimes( 2 );
		busy.mockReturnValue( false );
		await vi.waitFor( () => expect( three.render ).toHaveBeenCalledTimes( 3 ) );
		clock.mockRestore();
		// awake already: a Wake doesn't kick it twice
		scene.Wake();
		scene.Wake();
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
	function Registry() {
		const scene = new CsScene();
		const loads: { url: string; resolve: ( model: CsModel ) => void; reject: ( error: Error ) => void; }[] = [];
		const Load = vi.fn( ( url: string ) => new Promise<CsModel>( ( resolve, reject ) => loads.push( { url, resolve, reject } ) ) );
		const MakeModels = vi.fn( async () => ( { Load } as unknown as CsModels ) );

		return { scene, loads, Load, MakeModels, registry: new CsrRegistry( scene, MakeModels ) };
	}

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
		expect( registry.PhysicsPoseResources ).toEqual( { "PhysicsBindings.confirmed": 1, "PhysicsBindings.ready": 1 } );
		bind( 42, 8, 0 );
		expect( ready() ).toBe( false );
		expect( ready( 42, 8 ) ).toBe( false );
		expect( registry.PhysicsPoseResources ).toEqual( { "PhysicsBindings.confirmed": 0, "PhysicsBindings.ready": 0 } );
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
		expect( registry.PhysicsPoseResources ).toEqual( { "PhysicsBindings.confirmed": 0, "PhysicsBindings.ready": 0 } );
		registry.Spawn( 99, box, Pose, undefined, 0 );
		expect( ready( 99, 9 ) ).toBe( false );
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
		registry.Spawn( 2, { shape: RendMesh.Triangles, vertices: [ 0, 0, 0, 1, 0, 0, 0, 0, 1 ] }, Pose, undefined, 2 );
		await vi.waitFor( () => expect( three.compileAsync ).toHaveBeenCalled() );
	} );

	it( "primitives: one pool of instances per shape and size, posed, coloured, hidden, moved", () => {
		const { scene, registry } = Registry();

		registry.Spawn( 1, { shape: RendMesh.Box, size: [ 1, 1, 1 ] }, Pose, [ 1, 0, 0 ], 1 );
		registry.Spawn( 2, { shape: RendMesh.Box, size: [ 1, 1, 1 ] }, [ 2, 0, 0, 0, 0, 0, 1 ], undefined, 2 );
		registry.Spawn( 3, { shape: RendMesh.Sphere, diameter: 1 }, Pose, undefined, 3 );
		registry.Spawn( 4, { shape: RendMesh.Capsule, radius: 0.5, height: 2 }, Pose, undefined, 4 );
		registry.Spawn( 5, { shape: RendMesh.Cylinder, diameter: 1, height: 1 }, Pose, undefined, 5 );
		const pools = scene.Scene.children.filter( ( c ) => c instanceof InstancedMesh );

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
		// before a frame, what changed goes to the GPU
		scene.BeforeRender.forEach( ( before ) => before() );
		expect( ( pools[0] as InstancedMesh ).count ).toBe( 0 );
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
