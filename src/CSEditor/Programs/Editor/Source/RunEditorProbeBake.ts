import { Color, Vector3, WebGPURenderer } from "three/webgpu";
import { RenderMapProbeBake } from "../../../../CSEngine/Modules/Editor/LightBaker/Source/RenderMapProbeBake.ts";
import { SubmitProjectProbeBake } from "./BakeProjectProbes.ts";
import { CheckContinuousGeometryBudget, CheckContinuousProbeBudget, ContinuousProbeMapBytes } from "./ContinuousProbeBudget.ts";
import { ReadEditorText } from "./EditorText.ts";
import { ReadProbeBakeSettings } from "./ReadProbeBakeSettings.ts";
import { ReadProjectBakeMap } from "./ReadProjectBakeMap.ts";

async function Hash( value: unknown ): Promise<string> {
	const bytes = new TextEncoder().encode( JSON.stringify( value ) );
	const digest = new Uint8Array( await crypto.subtle.digest( "SHA-256", bytes ) );
	return Array.from( digest, byte => byte.toString( 16 ).padStart( 2, "0" ) ).join( "" );
}

/** Runs the saved bake document on a dedicated renderer. */
export async function RunEditorProbeBake( path: string, signal: AbortSignal, mode: "manual" | "continuous" = "manual" ) {
	signal.throwIfAborted();
	const text = await ReadEditorText( path, signal );
	signal.throwIfAborted();
	if ( text === undefined ) throw new Error( "Could not open bake settings." );
	const settings = ReadProbeBakeSettings( text );
	const { lighting, grid } = settings;
	if ( !lighting ) throw new Error( "Add lighting to the bake settings." );
	if ( mode === "continuous" ) CheckContinuousProbeBudget( settings );
	const maxMapBytes = mode === "continuous" ? ContinuousProbeMapBytes : 64 * 1024 * 1024;
	const map = await ReadProjectBakeMap( settings.map, maxMapBytes, signal );
	if ( mode === "continuous" ) CheckContinuousGeometryBudget( map.Indices.length / 3, grid.size );
	signal.throwIfAborted();
	const canvas = document.createElement( "canvas" );
	const gl = canvas.getContext( "webgl2" );
	if ( !gl ) throw new Error( "Lighting bake requires WebGL2." );
	const renderer = new WebGPURenderer( { canvas, forceWebGL: true } );
	try {
		await renderer.init();
		signal.throwIfAborted();
		const output = await RenderMapProbeBake( renderer, map, {
			grid: { ...grid, origin: new Vector3( ...grid.origin ), spacing: new Vector3( ...grid.spacing ) },
			capture: { ...settings.capture, bottomUp: true },
			fallback: new Color( ...lighting.fallback ),
			resolveAlbedo: async id => Object.hasOwn( lighting.materials, id )
				? new Color( ...lighting.materials[id]! ) : undefined,
			light: lighting,
			signedRange: settings.signedRange,
			maxTextureSize: gl.getParameter( gl.MAX_TEXTURE_SIZE ) as number,
			...(mode === "continuous" && {
				yieldCapture: () => new Promise<void>( resolve => setTimeout( resolve, 0 ) ),
			}),
		}, signal );
		const [geometry, materials, lights, uv, hash] = await Promise.all( [
			Hash( [map.Positions, map.Indices] ),
			Hash( [map.TriangleMaterials, lighting.materials, lighting.fallback] ),
			Hash( [lighting.towardLight, lighting.irradiance] ),
			Hash( map.LightmapUvs ?? null ), Hash( settings ),
		] );
		return await SubmitProjectProbeBake( settings.map, {
			solver: "directional-probes-1", quality: settings.quality, coverage: 1,
			hashes: { geometry, materials, lights, uv, settings: hash },
		}, output, signal );
	} finally {
		renderer.dispose();
	}
}
