/** @vitest-environment node */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MapProbeBakeOptions } from "../../../../CSEngine/Modules/Editor/LightBaker/Source/RenderMapProbeBake.ts";
import { ContinuousProbeMapBytes } from "../Source/ContinuousProbeBudget.ts";
import { RunEditorProbeBake } from "../Source/RunEditorProbeBake.ts";

const { init, dispose, render, readMap } = vi.hoisted( () => ({
	init: vi.fn(), dispose: vi.fn(), render: vi.fn(), readMap: vi.fn(),
}) );
vi.mock( "three/webgpu", async importOriginal => ({
	...await importOriginal<typeof import("three/webgpu")>(),
	WebGPURenderer: class {
		public init = init;
		public dispose = dispose;
	},
}) );
vi.mock( "../../../../CSEngine/Modules/Editor/LightBaker/Source/RenderMapProbeBake.ts", () => ({
	RenderMapProbeBake: render,
}) );
vi.mock( "../Source/ReadProjectBakeMap.ts", () => ({ ReadProjectBakeMap: readMap }) );

const settings = {
	version: 1, map: "Content/hall.cselevelbin", quality: "Preview",
	size: [1, 1, 1], origin: [1, 2, 3], spacing: [2, 3, 4],
	band: 1, captureSize: 8, near: 0.1, far: 12, signedRange: 4,
	lighting: {
		towardLight: [0, 1, 0], irradiance: [1, 1, 1], fallback: [0.3, 0.4, 0.5],
		materials: { plaster: [0.7, 0.6, 0.5] },
	},
};
const map = { Positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], Indices: [0, 1, 2], TriangleMaterials: ["plaster"] };
const published = { solver: "directional-probes-1" };
const assets = {
	textures: [Uint8Array.of( 1, 2, 3 )],
	probeField: { textureIndex: 0, band: 1, signedRange: 4 },
};

function SetBrowser( source: Response = Response.json( settings ), webgl = true ) {
	const fetch = vi.fn()
		.mockResolvedValueOnce( source )
		.mockResolvedValueOnce( Response.json( published ) );
	const getContext = vi.fn().mockReturnValue(
		webgl ? { MAX_TEXTURE_SIZE: 3379, getParameter: () => 2048 } : null,
	);
	vi.stubGlobal( "fetch", fetch );
	vi.stubGlobal( "document", { createElement: () => ({ getContext }) } );
	return { fetch, getContext };
}

beforeEach( () => {
	init.mockReset().mockResolvedValue( undefined );
	readMap.mockReset().mockResolvedValue( map );
	render.mockReset().mockResolvedValue( assets );
} );
afterEach( () => vi.unstubAllGlobals() );

it.each( ["manual", "continuous"] as const )( "publishes the %s bake and disposes its renderer", async mode => {
	const { fetch, getContext } = SetBrowser();
	const signal = new AbortController().signal;
	const defaultMode = mode === "manual" ? undefined : mode;

	await expect( RunEditorProbeBake( "hall.csebake", signal, defaultMode ) ).resolves.toEqual( published );
	expect( getContext ).toHaveBeenCalledExactlyOnceWith( "webgl2" );
	expect( readMap ).toHaveBeenCalledExactlyOnceWith(
		settings.map, mode === "continuous" ? ContinuousProbeMapBytes : 64 * 1024 * 1024, signal,
	);
	const [, geometry, options, captureSignal] = render.mock.calls[0]! as [
		unknown, unknown, MapProbeBakeOptions, AbortSignal
	];
	expect( geometry ).toBe( map );
	expect( captureSignal ).toBe( signal );
	expect( options.grid.origin.toArray() ).toEqual( [1, 2, 3] );
	expect( options.grid.spacing.toArray() ).toEqual( [2, 3, 4] );
	expect( options.capture.bottomUp ).toBe( true );
	expect( options.maxTextureSize ).toBe( 2048 );
	expect( (await options.resolveAlbedo( "plaster" ))?.toArray() ).toEqual( [0.7, 0.6, 0.5] );
	await expect( options.resolveAlbedo( "missing" ) ).resolves.toBeUndefined();
	expect( typeof options.yieldCapture ).toBe( mode === "continuous" ? "function" : "undefined" );
	await options.yieldCapture?.();

	const [route, request] = fetch.mock.calls[1] as [string, RequestInit];
	expect( route ).toBe( "/cse-probe-bake" );
	expect( request.signal ).toBe( signal );
	const body = JSON.parse( request.body as string );
	expect( body ).toMatchObject( {
		map: settings.map, textures: ["AQID"],
		metadata: { solver: published.solver, quality: "Preview", coverage: 1, probeField: assets.probeField },
	} );
	const hashes = body.metadata.hashes;
	expect( Object.keys( hashes ) ).toEqual( ["geometry", "materials", "lights", "uv", "settings"] );
	expect( Object.values( hashes ) ).toEqual( Array( 5 ).fill( expect.stringMatching( /^[a-f0-9]{64}$/u ) ) );
	expect( dispose ).toHaveBeenCalledOnce();
} );

it( "rejects cancellation and unusable settings before creating the renderer", async () => {
	const controller = new AbortController();
	const { fetch } = SetBrowser();
	controller.abort( new Error( "obsolete bake" ) );
	await expect( RunEditorProbeBake( "hall.csebake", controller.signal ) ).rejects.toThrow( "obsolete bake" );
	expect( fetch ).not.toHaveBeenCalled();

	const signal = new AbortController().signal;
	SetBrowser( new Response( null, { status: 404 } ) );
	await expect( RunEditorProbeBake( "hall.csebake", signal ) ).rejects.toThrow( "Could not open bake settings." );
	SetBrowser( Response.json( { ...settings, lighting: undefined } ) );
	await expect( RunEditorProbeBake( "hall.csebake", signal ) ).rejects.toThrow( "Add lighting to the bake settings." );
	SetBrowser( Response.json( { ...settings, size: [10, 10, 10] } ) );
	await expect( RunEditorProbeBake( "hall.csebake", signal, "continuous" ) ).rejects.toThrow( /lighting budget/ );
	expect( readMap ).not.toHaveBeenCalled();
	expect( init ).not.toHaveBeenCalled();
} );

it( "reports an unavailable context and disposes a renderer whose initialization fails", async () => {
	const signal = new AbortController().signal;
	SetBrowser( Response.json( settings ), false );
	await expect( RunEditorProbeBake( "hall.csebake", signal ) ).rejects.toThrow( "Lighting bake requires WebGL2." );
	expect( init ).not.toHaveBeenCalled();

	const { fetch } = SetBrowser();
	init.mockRejectedValueOnce( new Error( "renderer stopped" ) );
	await expect( RunEditorProbeBake( "hall.csebake", signal ) ).rejects.toThrow( "renderer stopped" );
	expect( fetch ).toHaveBeenCalledOnce();
	expect( render ).not.toHaveBeenCalled();
	expect( dispose ).toHaveBeenCalledOnce();
} );
