import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Color, Vector3 } from "three/webgpu";
import { expect, it, vi } from "vitest";
import { BakeMapProbes } from "../../Modules/Editor/LightBaker/Source/BakeMapProbes.ts";

it( "publishes the captured grid and preserves it if a subsequent capture aborts", async () => {
	const dir = await mkdtemp( join( tmpdir(), "cse-map-probe-" ) );
	try {
		const controller = new AbortController();
		const read = vi.fn( async () => Uint8Array.of( 255, 128, 64, 255 ) );
		const renderer: Parameters<typeof BakeMapProbes>[0] = {
			autoClear: true,
			getRenderTarget: () => null,
			getActiveCubeFace: () => 0,
			getActiveMipmapLevel: () => 0,
			getClearColor: color => color,
			getClearAlpha: () => 0,
			setClearColor: vi.fn(),
			setRenderTarget: vi.fn(),
			render: vi.fn(),
			readRenderTargetPixelsAsync: read,
		};
		const hash = "a".repeat( 64 );
		const options = {
			path: join( dir, "map.cselight" ),
			metadata: {
				solver: "raster-1", coverage: 1, quality: "Preview",
				hashes: { geometry: hash, materials: hash, lights: hash, uv: hash, settings: hash },
			},
			grid: { size: [1, 1, 1], band: 1, origin: new Vector3(), spacing: new Vector3( 1, 1, 1 ) },
			capture: { size: 1, near: 0.1, far: 4, bottomUp: false },
			fallback: new Color(), resolveAlbedo: async () => undefined,
			light: { towardLight: [1, 0, 0], irradiance: [1, 1, 1] },
			signedRange: 4, maxTextureSize: 4,
		} satisfies Parameters<typeof BakeMapProbes>[2];
		const map = { Positions: Float32Array.of( 0, 0, 0, 0, 1, 0, 0, 0, 1 ), Indices: Uint32Array.of( 0, 1, 2 ) };
		const result = await BakeMapProbes( renderer, map, options );
		expect( read ).toHaveBeenCalledTimes( 12 );
		expect( result.probeField?.size ).toEqual( [1, 1, 1] );
		expect( (await readFile( join( dir, result.probeField!.path ) )).readUInt32LE( 20 ) ).toBe( 4 );
		const original = await readFile( options.path, "utf8" );
		read.mockImplementationOnce( async () => {
			controller.abort();
			return new Uint8Array( 4 );
		} );
		await expect( BakeMapProbes( renderer, map, options, controller.signal ) )
			.rejects.toHaveProperty( "name", "AbortError" );
		expect( await readFile( options.path, "utf8" ) ).toBe( original );
	} finally {
		await rm( dir, { recursive: true, force: true } );
	}
} );
