import type { RenderMapProbeBake } from "../../../../CSEngine/Modules/Editor/LightBaker/Source/RenderMapProbeBake.ts";
import type { BakedLightingManifest } from "../../../../CSEngine/Modules/Engine/BakedLighting/Source/Index.ts";

type FProjectProbeBakeAssets = Awaited<ReturnType<typeof RenderMapProbeBake>>;
type FProjectProbeBakeMetadata = Pick<BakedLightingManifest, "solver" | "quality" | "hashes" | "coverage">;

/** Sends the completed bake to the project host for atomic publication. */
export async function SubmitProjectProbeBake(
	map: string, metadata: FProjectProbeBakeMetadata, assets: FProjectProbeBakeAssets,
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
