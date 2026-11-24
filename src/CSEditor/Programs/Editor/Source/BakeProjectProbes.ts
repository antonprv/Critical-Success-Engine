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
