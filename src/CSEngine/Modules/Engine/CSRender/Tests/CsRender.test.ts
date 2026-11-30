/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { BoxGeometry, Color, HalfFloatType, Mesh, MeshLambertMaterial, SRGBColorSpace, UnsignedByteType, Vector2, type RenderTarget } from "three/webgpu";
import { submit } from "../Vendor/three/src/renderers/webgpu/utils/WebGPUCommands.js";
import {
	BackendChoiceOf,
	ChooseBackend,
	RequireWebGPUBackend,
	CsRenderer,
	CsScene,
	type RendererLike,
} from "../Source/Index";

describe( "the backend", () => {
	it( "is the most advanced the browser has: WebGPU with an adapter, else WebGL2", async () => {
		const adapter = { requestAdapter: async () => ( {} ) };

		expect( await ChooseBackend( "auto", adapter ) ).toBe( "WebGPU" );
		expect( await ChooseBackend( "webgpu", adapter ) ).toBe( "WebGPU" );
		expect( await ChooseBackend( "webgl2", adapter ) ).toBe( "WebGL2" );
		expect( await ChooseBackend( "auto", { requestAdapter: async () => null } ) ).toBe( "WebGL2" );
		expect( await ChooseBackend( "webgpu", { requestAdapter: async () => Promise.reject( new Error( "lost" ) ) } ) ).toBe( "WebGL2" );
		// Node: no navigator.gpu
		expect( await ChooseBackend( "auto" ) ).toBe( "WebGL2" );
		expect( await ChooseBackend( "webgl1", adapter ) ).toBe( "WebGL1" );
		expect( [ BackendChoiceOf( "webgpu" ), BackendChoiceOf( "webgl2" ), BackendChoiceOf( "webgl1" ), BackendChoiceOf( "x" ), BackendChoiceOf( null ) ] )
			.toEqual( [ "webgpu", "webgl2", "webgl1", "auto", "auto" ] );
	} );

	it( "requires WebGPU for desktop games instead of falling back to WebGL", async () => {
		const adapter = { requestAdapter: async () => ( {} ) };

		expect( await RequireWebGPUBackend( adapter ) ).toBe( "WebGPU" );
		await expect( RequireWebGPUBackend( { requestAdapter: async () => null } ) )
			.rejects.toThrow( "Desktop games require WebGPU" );
		const lost = {
			requestAdapter: async () => Promise.reject( new Error( "lost" ) ),
		};

		await expect( RequireWebGPUBackend( lost ) )
			.rejects.toThrow( "Desktop games require WebGPU" );
	} );
} );

/** three.js's renderer stood in for: what it was asked, a WebGL2 or a WebGPU backend. */
function FakeThree( backend: RendererLike["backend"] ) {
	const three = {
		init: vi.fn( async () => undefined ),
		setPixelRatio: vi.fn(),
		setSize: vi.fn(),
		render: vi.fn(),
		compileAsync: vi.fn( async () => undefined ),
		dispose: vi.fn(),
		target: null as unknown,
		setRenderTarget: vi.fn( ( target: unknown ) => {
			three.target = target;
		} ),
		getRenderTarget: vi.fn( () => three.target as null ),
		setClearColor: vi.fn(),
		getClearColor: vi.fn( ( color: Color ) => color.set( 0.1, 0.2, 0.3 ) ),
		getClearAlpha: vi.fn( () => 1 ),
		getDrawingBufferSize: vi.fn( ( size: Vector2 ) => size.set( 640, 480 ) ),
		shadowMap: { enabled: false },
		info: { render: { drawCalls: 3, triangles: 36 } },
		backend,
	};
	const made: Record<string, unknown>[] = [];

	const backends: string[] = [];

	return { three, made, backends, Make: ( parameters: Record<string, unknown>, kind: string ) => ( made.push( parameters ), backends.push( kind ), three ) };
}

/** A WebGL2 context's fences: signalled when the test says. */
function FakeGl() {
	const signalled = new Set<object>();

	return {
		signalled,
		gl: {
			SYNC_GPU_COMMANDS_COMPLETE: 1, SYNC_STATUS: 2, SIGNALED: 3,
			fenceSync: vi.fn( () => ( {} ) ),
			flush: vi.fn(),
			getSyncParameter: ( fence: object ) => ( signalled.has( fence ) ? 3 : 0 ),
			deleteSync: vi.fn(),
		} as unknown as WebGL2RenderingContext,
	};
}

describe( "the renderer", () => {
	it( "draws the scene's passes before the frame, each into its target, cleared to nothing; the frame's target and colour as they were", async () => {
		const { gl } = FakeGl();
		const { three, Make } = FakeThree( { gl } );
		const renderer = await CsRenderer.Create( { getContext: () => ( {} ) } as unknown as OffscreenCanvas, { Backend: "webgl2", Make } );
		const scene = new CsScene();
		const target = { isRenderTarget: true } as unknown as RenderTarget;
		const sizes: number[][] = [];

		scene.Passes.push( ( draw ) => {
			sizes.push( [ draw.Width, draw.Height ] );
			draw.Into( target, scene.Scene, scene.Camera );
		} );
		renderer.Render( scene );
		expect( sizes ).toEqual( [ [ 640, 480 ] ] );
		expect( three.setRenderTarget.mock.calls ).toEqual( [ [ target ], [ null ] ] );
		expect( three.setClearColor.mock.calls.map( ( [ color, alpha ] ) => [ ( color as Color ).toArray(), alpha ] ) ).toEqual( [ [ [ 0, 0, 0 ], 0 ], [ [ 0.1, 0.2, 0.3 ], 1 ] ] );
		// the pass first, then the frame
		expect( three.render.mock.calls.length ).toBe( 2 );
		renderer.Dispose();
	} );

	it( "times a frame's parts as spans when it has a timer, and gives the same info object every frame", async () => {
		const { gl } = FakeGl();
		const { Make } = FakeThree( { gl } );
		const renderer = await CsRenderer.Create( { getContext: () => ( {} ) } as unknown as OffscreenCanvas, { Backend: "webgl2", Make } );
		const scene = new CsScene();
		const spans: string[] = [];

		renderer.Timer = { Begin: () => 0, End: ( name ) => spans.push( name ) };
		renderer.Render( scene );
		// no passes: no span for them
		expect( spans ).toEqual( [ "render.prepare", "render.draw", "render.fence" ] );
		spans.length = 0;
		scene.Passes.push( () => undefined );
		renderer.Render( scene );
		expect( spans ).toEqual( [ "render.prepare", "render.passes", "render.draw", "render.fence" ] );
		expect( renderer.Info ).toEqual( { Draws: 3, Triangles: 36 } );
		expect( renderer.Info ).toBe( renderer.Info );
		renderer.Dispose();
	} );

	it( "shows the canvas at most every ShowEveryMs: the frames between drawn into a target of its size, made again when it changes", async () => {
		const { gl } = FakeGl();
		const { three, Make } = FakeThree( { gl } );
		const renderer = await CsRenderer.Create( { getContext: () => ( {} ) } as unknown as OffscreenCanvas, { Backend: "webgl2", Make } );
		const scene = new CsScene();
		let now = 100;

		vi.spyOn( performance, "now" ).mockImplementation( () => now );
		renderer.ShowEveryMs = 4;
		renderer.Render( scene ); // shown
		now = 102;
		renderer.Render( scene ); // not: into the target
		const first = three.setRenderTarget.mock.calls[0]![0] as RenderTarget;

		expect( [ first.width, first.height ] ).toEqual( [ 640, 480 ] );
		expect( three.setRenderTarget.mock.calls ).toEqual( [ [ first ], [ null ] ] );
		now = 103;
		renderer.Render( scene ); // the same target
		expect( three.setRenderTarget.mock.calls[2]![0] ).toBe( first );
		three.getDrawingBufferSize.mockImplementation( ( size: Vector2 ) => size.set( 800, 600 ) );
		renderer.Render( scene ); // a new size: a new target
		expect( ( three.setRenderTarget.mock.calls[4]![0] as RenderTarget ).width ).toBe( 800 );
		three.getDrawingBufferSize.mockImplementation( ( size: Vector2 ) => size.set( 800, 500 ) );
		renderer.Render( scene ); // the height alone
		expect( ( three.setRenderTarget.mock.calls[6]![0] as RenderTarget ).height ).toBe( 500 );
		now = 104;
		const calls = three.setRenderTarget.mock.calls.length;

		renderer.Render( scene ); // 4 ms after: shown
		expect( three.setRenderTarget.mock.calls.length ).toBe( calls );
		renderer.Dispose();
		vi.restoreAllMocks();
	} );

	it( "draws on WebGL2 with a fence a frame, and counts the frames still on the GPU", async () => {
		const { gl, signalled } = FakeGl();
		const { three, made, Make } = FakeThree( { gl } );
		const canvas = { getContext: () => ( {} ) } as unknown as OffscreenCanvas;

		vi.stubGlobal( "navigator", { platform: "Linux x86_64" } );
		const renderer = await CsRenderer.Create( canvas, { Backend: "webgl2", Antialias: true, Make } );
		const scene = new CsScene();

		expect( renderer.Backend ).toBe( "WebGL2" );
		expect( renderer.GpuEvents ).toBe( false );
		// its own WebGL2 context (multisampled, as asked), on the faster GPU of two
		expect( made ).toEqual( [ { canvas, antialias: true, forceWebGL: true, context: {}, powerPreference: "high-performance" } ] );
		// on Windows the system picks the GPU (the browser ignores the wish, and warns)
		vi.stubGlobal( "navigator", { platform: "Win32" } );
		await CsRenderer.Create( canvas, { Backend: "webgl2", Make } );
		expect( made[1] ).not.toHaveProperty( "powerPreference" );
		vi.stubGlobal( "navigator", undefined );
		await CsRenderer.Create( canvas, { Backend: "webgl2", Make } );
		expect( made[2] ).toHaveProperty( "powerPreference" );
		vi.unstubAllGlobals();
		expect( three.init ).toHaveBeenCalled();
		renderer.Resize( 800, 600, 2 );
		expect( three.setPixelRatio ).toHaveBeenCalledWith( 2 );
		expect( three.setSize ).toHaveBeenCalledWith( 800, 600, false );
		const preparedHeights: number[] = [];

		scene.BeforeRender.push( () => {
			preparedHeights.push( scene.ViewportHeight );
		} );
		await renderer.Compile( new Mesh(), scene );
		renderer.Render( scene );
		renderer.Render( scene );
		expect( three.render ).toHaveBeenCalledWith( scene.Scene, scene.Camera );
		expect( preparedHeights ).toEqual( [ 1200, 1200, 1200 ] );
		expect( renderer.GpuBusy( 2 ) ).toBe( true );
		signalled.add( vi.mocked( gl.fenceSync ).mock.results[0]!.value as object );
		expect( renderer.GpuBusy( 2 ) ).toBe( false );
		expect( gl.deleteSync ).toHaveBeenCalledTimes( 1 );
		expect( renderer.Info ).toEqual( { Draws: 3, Triangles: 36 } );
		// what the GPU holds: three.js's counts and bytes (none told: zeros)
		expect( renderer.Resources["Gpu.textures"] ).toBe( 0 );
		( three as { info: { memory?: Record<string, number>; }; } ).info.memory = { textures: 5, programs: 2, total: 1024 };
		expect( renderer.Resources ).toEqual( {
			"Gpu.geometries": 0, "Gpu.textures": 5, "Gpu.programs": 2, "Gpu.renderTargets": 0, "Gpu.uniformBuffers": 0, "Memory.Gpu": 1024,
		} );
		renderer.Dispose();
		expect( gl.deleteSync ).toHaveBeenCalledTimes( 2 );
		expect( three.dispose ).toHaveBeenCalled();
		// a lost context gives no fence: nothing to wait for
		vi.mocked( gl.fenceSync ).mockReturnValueOnce( null );
		renderer.Render( scene );
		expect( renderer.GpuBusy( 1 ) ).toBe( false );
	} );

	it( "on WebGPU counts the submitted work not yet done", async () => {
		let done: () => void = () => undefined;
		const queue = { onSubmittedWorkDone: () => new Promise<void>( ( resolve ) => {
			done = resolve;
		} ) };
		const { three, made, Make } = FakeThree( { device: { queue } } );
		const pipelines = { asyncPipelines: false };

		( three as { _pipelines?: typeof pipelines; } )._pipelines = pipelines;
		const renderer = await CsRenderer.Create( { getContext: () => ( {} ) } as unknown as OffscreenCanvas, { Gpu: { requestAdapter: async () => ( {} ) }, Make } );

		expect( renderer.Backend ).toBe( "WebGPU" );
		// its pipelines made in the background: no frame waits for a shader
		expect( pipelines.asyncPipelines ).toBe( true );
		// the GPU's frame times: where the device has timestamp queries
		const backend = three.backend as { hasFeature?( name: string ): boolean; trackTimestamp?: boolean; timestampQueryPool?: unknown; };

		expect( renderer.MeasureGpu( true ) ).toBe( false );
		backend.hasFeature = ( name ) => name === "timestamp-query";
		expect( [ renderer.MeasureGpu( true ), backend.trackTimestamp ] ).toEqual( [ true, true ] );
		expect( [ renderer.MeasureGpu( false ), backend.trackTimestamp ] ).toEqual( [ false, false ] );
		// each frame's passes summed, by three.js's frame number
		expect( renderer.Frame ).toBe( 0 );
		( three.info as { frame?: number; } ).frame = 7;
		expect( renderer.Frame ).toBe( 7 );
		expect( await renderer.GpuFrames() ).toEqual( [] );
		const resolve = vi.fn( async () => undefined );

		( three as { resolveTimestampsAsync?: unknown; } ).resolveTimestampsAsync = resolve;
		backend.timestampQueryPool = { render: { timestamps: new Map( [ [ "r:0:1:f7", 1.5 ], [ "r:1:2:f7", 0.5 ], [ "r:0:1:f8", 2 ], [ "odd", 1 ] ] ) } };
		expect( await renderer.GpuFrames() ).toEqual( [ [ 7, 2 ], [ 8, 2 ], [ -1, 1 ] ] );
		expect( resolve ).toHaveBeenCalledWith( "render" );
		backend.timestampQueryPool = { render: null };
		expect( await renderer.GpuFrames() ).toEqual( [] );
		expect( made[0] ).toMatchObject( { antialias: false, forceWebGL: false } );
		renderer.Render( new CsScene() );
		expect( renderer.GpuBusy( 1 ) ).toBe( true );
		done();
		await vi.waitFor( () => expect( renderer.GpuBusy( 1 ) ).toBe( false ) );
		// a backend without either (before it has a device): never busy
		const webgl = FakeThree( {} );
		const glPipelines = { asyncPipelines: false };

		( webgl.three as { _pipelines?: typeof glPipelines; } )._pipelines = glPipelines;
		const bare = await CsRenderer.Create( { getContext: () => ( {} ) } as unknown as OffscreenCanvas, { Backend: "webgl2", Make: webgl.Make } );

		// (WebGL: as three.js makes them)
		expect( glPipelines.asyncPipelines ).toBe( false );

		bare.Render( new CsScene() );
		expect( bare.GpuBusy( 1 ) ).toBe( false );
		expect( bare.GpuEvents ).toBe( false );
		bare.Dispose();
	} );

	it( "notifies queue progress after retirement, including failure, until disposed", async () => {
		const pending: { Done(): void; Fail( error: Error ): void; }[] = [];
		const queue = { onSubmittedWorkDone: vi.fn( () => new Promise<void>( ( resolve, reject ) => {
			pending.push( { Done: resolve, Fail: reject } );
		} ) ) };
		const { Make } = FakeThree( { device: { queue } } );
		const renderer = await CsRenderer.Create( { getContext: () => ( {} ) } as unknown as OffscreenCanvas, {
			Gpu: { requestAdapter: async () => ( {} ) }, Make,
		} );
		const scene = new CsScene();

		expect( renderer.GpuEvents ).toBe( true );
		expect( renderer.OnGpuProgress ).toBeNull();
		renderer.Render( scene );
		pending[0]!.Done();
		await Promise.resolve();
		expect( renderer.GpuBusy( 1 ) ).toBe( false );
		const wake = vi.fn( () => expect( renderer.GpuBusy( 1 ) ).toBe( false ) );

		renderer.OnGpuProgress = wake;
		renderer.Render( scene );
		expect( renderer.GpuBusy( 1 ) ).toBe( true );
		pending[1]!.Done();
		await Promise.resolve();
		expect( wake ).toHaveBeenCalledTimes( 1 );
		renderer.Render( scene );
		pending[2]!.Fail( new Error( "device lost" ) );
		await Promise.resolve();
		expect( wake ).toHaveBeenCalledTimes( 2 );
		renderer.Render( scene );
		renderer.Dispose();
		pending[3]!.Done();
		await Promise.resolve();
		expect( renderer.OnGpuProgress ).toBeNull();
		expect( renderer.GpuBusy( 1 ) ).toBe( false );
		expect( wake ).toHaveBeenCalledTimes( 2 );
		expect( queue.onSubmittedWorkDone ).toHaveBeenCalledTimes( 4 );
	} );

	it( "separates encoding from ordered submission before the completion fence", async () => {
		const calls: unknown[] = [];
		const queue = {
			submit: vi.fn( ( commands: unknown[] ) => calls.push( [...commands] ) ),
			onSubmittedWorkDone: vi.fn( async () => {
				calls.push( "fence" );
			} ),
		};
		const device = { queue };
		const { three, Make } = FakeThree( { device } );
		const renderer = await CsRenderer.Create( { getContext: () => ( {} ) } as unknown as OffscreenCanvas,
			{ Gpu: { requestAdapter: async () => ( {} ) }, Make } );

		expect( renderer.BatchingActive ).toBe( false );
		renderer.SubmissionBatching = true;
		expect( renderer.BatchingActive ).toBe( true );
		expect( renderer.SubmissionStats ).toBeNull();
		three.render.mockImplementation( () => {
			submit( device, "A" );
			submit( device, "B" );
			expect( calls ).toEqual( [] );
		} );
		renderer.Render( new CsScene() );
		expect( calls ).toEqual( [["A", "B"], "fence"] );
		expect( renderer.SubmissionStats ).toMatchObject( { Commands: 2, Submissions: 1, Pending: 0, Depth: 0 } );
		expect( renderer.Resources ).toMatchObject( { "Rhi.commands": 2, "Rhi.submissions": 1, "Rhi.maxPending": 2 } );
		three.render.mockImplementation( () => {
			submit( device, "partial" );
			throw new Error( "encode" );
		} );
		expect( () => renderer.Render( new CsScene() ) ).toThrow( "encode" );
		expect( renderer.SubmissionStats ).toMatchObject( { Depth: 0, Pending: 0 } );
		expect( calls.at( -1 ) ).toEqual( ["partial"] );
		renderer.SubmissionBatching = false;
		expect( renderer.SubmissionStats ).toBeNull();
	} );

	it( "batching is unavailable on GL and a WebGPU stand-in without submission", async () => {
		for ( const backend of [{}, { device: { queue: { onSubmittedWorkDone: async () => undefined } } }] ) {
			const { Make } = FakeThree( backend );
			const renderer = await CsRenderer.Create( { getContext: () => ( {} ) } as unknown as OffscreenCanvas,
				{ Backend: "device" in backend ? "webgpu" : "webgl2", Gpu: { requestAdapter: async () => ( {} ) }, Make } );

			renderer.SubmissionBatching = true;
			expect( renderer.BatchingActive ).toBe( false );
			expect( renderer.SubmissionStats ).toBeNull();
		}
	} );

	it( "without WebGPU, takes the canvas's WebGL2 context; without WebGL2, WebGL1", async () => {
		const gl2 = { webgl2: true };
		const gl1 = {
			getExtension: ( name: string ) => ( { name } ),
			getSupportedExtensions: () => [],
		};
		const Canvas = ( contexts: Record<string, unknown> ) => ( {
			getContext: vi.fn( ( version: string ) => contexts[version] ?? null ),
		} ) as unknown as OffscreenCanvas;
		const two = FakeThree( {} );
		const webgl2 = Canvas( { webgl2: gl2 } );

		expect( ( await CsRenderer.Create( webgl2, { Make: two.Make } ) ).Backend ).toBe( "WebGL2" );
		expect( two.made[0] ).toMatchObject( { context: gl2, forceWebGL: true } );
		expect( webgl2.getContext ).toHaveBeenCalledWith( "webgl2", { antialias: false, alpha: true, depth: true, stencil: false, powerPreference: "high-performance" } );
		const one = FakeThree( {} );
		const renderer = await CsRenderer.Create( Canvas( { webgl: gl1 } ), { Antialias: true, Make: one.Make } );

		expect( [ renderer.Backend, one.backends[0] ] ).toEqual( [ "WebGL1", "WebGL1" ] );
		expect( one.made[0] ).toMatchObject( { antialias: false, forceWebGL: true, outputBufferType: HalfFloatType } );
		expect( ( one.made[0]!["context"] as { Gl1: unknown; } ).Gl1 ).toBe( gl1 );
		// bare WebGL 1.0: an 8-bit target
		const bare = FakeThree( {} );

		const unpooled = await CsRenderer.Create( Canvas( { webgl: gl1 } ), { Backend: "webgl1", Gl1Hide: "all", Make: bare.Make } );

		expect( bare.made[0] ).toMatchObject( { outputBufferType: UnsignedByteType } );
		// instancing: everywhere but bare WebGL1
		expect( [ renderer.Instancing, unpooled.Instancing ] ).toEqual( [ true, false ] );
		await expect( CsRenderer.Create( Canvas( {} ), { Make: bare.Make } ) ).rejects.toThrow( /no WebGL/ );
		// three.js's renderer on WebGL1 by default (it can't start on a stand-in)
		await expect( CsRenderer.Create( Canvas( { webgl: gl1 } ), { Backend: "webgl1" } ) ).rejects.toThrow();
	} );

	it( "names the GPU that draws, as the browser does", async () => {
		const Name = async ( backend: RendererLike["backend"] ) => ( await CsRenderer.Create( { getContext: () => ( {} ) } as unknown as OffscreenCanvas, { Backend: "webgl2", Make: FakeThree( backend ).Make } ) ).Gpu;
		const gl = ( names: object | null ) => ( { RENDERER: 7, getExtension: () => names, getParameter: ( p: number ) => ( p === 1 ? "RTX (unmasked)" : "WebKit WebGL" ) } ) as unknown as WebGL2RenderingContext;
		const queue = { onSubmittedWorkDone: async () => undefined };

		expect( await Name( { gl: gl( { UNMASKED_RENDERER_WEBGL: 1 } ) } ) ).toBe( "RTX (unmasked)" );
		expect( await Name( { gl: gl( null ) } ) ).toBe( "WebKit WebGL" );
		expect( await Name( { device: { queue, adapterInfo: { vendor: "nvidia", architecture: "lovelace", description: "" } } } ) ).toBe( "nvidia lovelace" );
		expect( await Name( { device: { queue } } ) ).toBe( "" );
	} );

	it( "is three.js's WebGPURenderer by default (which can't start in Node: no GPU)", async () => {
		await expect( CsRenderer.Create( { getContext: () => ( {} ) } as unknown as OffscreenCanvas, { Backend: "webgl2" } ) ).rejects.toThrow();
	} );
} );

describe( "the scene", () => {
	it( "releases instance buffers when removing a pool with shared geometry", () => {
		const scene = new CsScene();
		const shared = new BoxGeometry( 1, 1, 1 );
		const geometryDisposed = vi.fn();

		shared.addEventListener( "dispose", geometryDisposed );
		scene.SpawnInstances( 1, { Kind: "Geometry", Geometry: shared },
			[ [ 0, 0, 0, 0, 0, 0, 1 ] ] );
		const pool = scene.Scene.children.find( object => "instanceMatrix" in object ) as import( "three/webgpu" ).InstancedMesh;
		const matrixDisposed = vi.fn();
		const objectDisposed = vi.fn();

		pool.instanceMatrix.addEventListener( "dispose", matrixDisposed );
		pool.addEventListener( "dispose", objectDisposed );
		scene.Remove( 1 );
		scene.Remove( 1 );
		expect( matrixDisposed ).toHaveBeenCalledTimes( 1 );
		expect( objectDisposed ).toHaveBeenCalledTimes( 1 );
		expect( geometryDisposed ).not.toHaveBeenCalled();
		shared.dispose();
	} );

	it( "holds the engine's entities by id: shapes, poses, colours, visibility", () => {
		const scene = new CsScene();
		const lights = scene.Scene.children.length;

		scene.Spawn( 1, { Kind: "Box", Size: [ 1, 2, 3 ] }, [ 1, 2, 3, 0, 0, 0, 1 ], [ 1, 0, 0 ] );
		scene.Spawn( 2, { Kind: "Sphere", Diameter: 2 }, [ 0, 0, 0, 0, 0, 0, 1 ] );
		scene.Spawn( 3, { Kind: "Capsule", Radius: 0.5, Height: 2 }, [ 0, 0, 0, 0, 0, 0, 1 ] );
		scene.Spawn( 4, { Kind: "Cylinder", Diameter: 1, Height: 3 }, [ 0, 0, 0, 0, 0, 0, 1 ] );
		scene.Spawn( 5, { Kind: "Capsule", Radius: 2, Height: 1 }, [ 0, 0, 0, 0, 0, 0, 1 ] );
		expect( [ scene.Count, scene.Scene.children.length - lights, scene.Has( 1 ), scene.Has( 9 ) ] ).toEqual( [ 5, 5, true, false ] );
		const box = scene.Scene.children.find( ( c ) => c instanceof Mesh && c.position.x === 1 ) as Mesh;

		// the engine's colours are sRGB: kept as such in three.js's linear space
		const half = new Color().setRGB( 0.5, 0.5, 0.5, SRGBColorSpace ).r;

		expect( half ).toBeCloseTo( 0.214, 3 );
		expect( [ box.position.toArray(), ( box.material as MeshLambertMaterial ).color.toArray() ] ).toEqual( [ [ 1, 2, 3 ], [ 1, 0, 0 ] ] );
		scene.SetPose( 1, [ 4, 5, 6, 0, 1, 0, 0 ] );
		scene.SetColor( 1, [ 0, 1, 0 ] );
		scene.SetVisible( 1, false );
		expect( [ box.position.toArray(), box.quaternion.toArray(), ( box.material as MeshLambertMaterial ).color.toArray(), box.visible ] )
			.toEqual( [ [ 4, 5, 6 ], [ 0, 1, 0, 0 ], [ 0, 1, 0 ], false ] );
		// a spawn again replaces it; what isn't there is ignored
		scene.Spawn( 1, { Kind: "Sphere", Diameter: 1 }, [ 0, 0, 0, 0, 0, 0, 1 ] );
		expect( scene.Count ).toBe( 5 );
		scene.SetPose( 9, [ 0, 0, 0, 0, 0, 0, 1 ] );
		scene.SetVisible( 9, true );
		scene.SetColor( 9, [ 1, 1, 1 ] );
		const sphere = scene.Scene.children.find( ( c ) => c instanceof Mesh && c.geometry.type === "SphereGeometry" && c.position.x === 0 )!;
		const disposed = vi.fn();

		sphere.addEventListener( "dispose", disposed );
		scene.Remove( 9 );
		scene.Remove( 2 );
		expect( scene.Count ).toBe( 4 );
		// the renderer is told to free what it keeps for the removed object
		expect( disposed ).toHaveBeenCalledTimes( 1 );
		scene.Clear();
		expect( [ scene.Count, scene.Scene.children.length ] ).toEqual( [ 0, lights ] );
	} );

	it( "has the camera the engine poses, and its clear colour", () => {
		const scene = new CsScene();

		scene.PoseCamera( [ 1, 2, 3, 0, 0, 0, 1 ], Math.PI / 2 );
		scene.SetAspect( 2 );
		scene.SetClearColor( 1, 0, 0 );
		expect( [ scene.Camera.position.toArray(), scene.Camera.fov, scene.Camera.aspect ] ).toEqual( [ [ 1, 2, 3 ], 90, 2 ] );
		expect( ( scene.Scene.background as { toArray(): number[]; } ).toArray() ).toEqual( [ 1, 0, 0 ] );
	} );
} );
