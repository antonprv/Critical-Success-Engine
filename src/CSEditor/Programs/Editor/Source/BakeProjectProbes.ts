import type { RenderMapProbeBake } from "../../../../CSEngine/Modules/Editor/LightBaker/Source/RenderMapProbeBake.ts";
import type { BakedLightingManifest } from "../../../../CSEngine/Modules/Engine/BakedLighting/Source/Index.ts";

type RenderArgs = Parameters<typeof RenderMapProbeBake>;
type Assets = Awaited<ReturnType<typeof RenderMapProbeBake>>;
type Metadata = Pick<BakedLightingManifest, "solver" | "quality" | "hashes" | "coverage">;

/** Sends the completed bake to the project host for atomic publication. */
export async function SubmitProjectProbeBake(
	map: string, metadata: Metadata, assets: Assets,
	signal?: AbortSignal, endpoint: string | URL = "/cse-probe-bake",
): Promise<BakedLightingManifest> {
	signal?.throwIfAborted();
	const textures = assets.textures.map( bytes => {
		let binary = "";
		for ( let offset = 0; offset < bytes.length; offset += 8192 ) {
			binary += String.fromCharCode( ...bytes.subarray( offset, offset + 8192 ) );
		}
		return btoa( binary );
	} );
	const response = await fetch( endpoint, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify( { map, metadata: { ...metadata, probeField: assets.probeField }, textures } ),
		...(signal && { signal }),
	} );
	if ( !response.ok ) {
		throw new Error( `Probe bake could not be published (HTTP ${ response.status })` );
	}
	return response.json();
}

/** Runs the explicit editor bake operation with its selected map and settings. */
export async function BakeProjectProbes(
	renderer: RenderArgs[0], mapPath: string, maximumBytes: number,
	options: RenderArgs[2], metadata: Metadata, signal?: AbortSignal,
): Promise<BakedLightingManifest> {
	const { RenderMapProbeBake } = await import(
		"../../../../CSEngine/Modules/Editor/LightBaker/Source/RenderMapProbeBake.ts"
	);
	const { ReadProjectBakeMap } = await import( "./ReadProjectBakeMap.ts" );
	const map = await ReadProjectBakeMap( mapPath, maximumBytes, signal );
	const assets = await RenderMapProbeBake( renderer, map, options, signal );
	return SubmitProjectProbeBake( mapPath, metadata, assets, signal );
}


/** Executes a bake using the grid and quality authored in a .csebake document. */
export async function BakeProjectProbeSettings(
	renderer: RenderArgs[0], text: string, maximumBytes: number,
	scene: Pick<RenderArgs[2], "fallback" | "resolveAlbedo" | "light" | "maxTextureSize">
		& { bottomUp: boolean; },
	metadata: Omit<Metadata, "quality" | "hashes"> & { hashes: Omit<Metadata["hashes"], "settings">; },
	signal?: AbortSignal,
): Promise<BakedLightingManifest> {
	signal?.throwIfAborted();
	const { ReadProbeBakeSettings } = await import( "./ReadProbeBakeSettings.ts" );
	const settings = ReadProbeBakeSettings( text );
	const { Color, Vector3 } = await import( "three/webgpu" );
	const { grid, capture, lighting } = settings;
	const digest = await crypto.subtle.digest( "SHA-256",
		new TextEncoder().encode( JSON.stringify( settings ) ) );
	const settingsHash = Array.from( new Uint8Array( digest ),
		byte => byte.toString( 16 ).padStart( 2, "0" ) ).join( "" );
	return BakeProjectProbes( renderer, settings.map, maximumBytes, {
		...scene,
		...(lighting && {
			fallback: new Color( ...lighting.fallback ),
			resolveAlbedo: async ( id: string ) => {
				const rgb = Object.hasOwn( lighting.materials, id ) ? lighting.materials[id] : undefined;
				return rgb && new Color( ...rgb );
			},
			light: { towardLight: lighting.towardLight, irradiance: lighting.irradiance },
		}),
		grid: { ...grid, origin: new Vector3( ...grid.origin ), spacing: new Vector3( ...grid.spacing ) },
		capture: { ...capture, bottomUp: scene.bottomUp },
		signedRange: settings.signedRange,
	}, {
		...metadata, quality: settings.quality, hashes: { ...metadata.hashes, settings: settingsHash },
	}, signal );
}
