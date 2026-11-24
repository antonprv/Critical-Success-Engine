import { PackProbeField } from "../../../Engine/CSRender/Source/PackProbeField.ts";
import type { ProbeField } from "../../../Engine/CSRender/Source/SampleProbeField.ts";
import type { BakedProbeField } from "../../../Engine/BakedLighting/Source/Index.ts";
import { EncodeLightingTexture } from "./EncodeLightingTexture.ts";
import { PublishLightingBake } from "./PublishLightingBake.ts";

/** Publishes a solved probe grid in the signed RGBA8 format shared by all backends. */
export async function PublishProbeBake(
	path: string,
	inputs: Omit<Parameters<typeof PublishLightingBake>[1], "probeField">,
	field: ProbeField,
	grid: Pick<BakedProbeField, "origin" | "spacing" | "signedRange">,
	maxTextureSize: number,
	signal?: AbortSignal,
) {
	signal?.throwIfAborted();
	const atlas = PackProbeField( field, maxTextureSize, grid.signedRange );
	try {
		const { width, height, data } = atlas.image;
		if ( !(data instanceof Uint8Array) ) {
			throw new TypeError( "Expected a signed RGBA8 probe atlas" );
		}
		const bytes = EncodeLightingTexture( width, height, data );
		return await PublishLightingBake( path, {
			...inputs,
			probeField: { ...grid, size: field.size, band: field.band, textureIndex: 0 },
		}, [bytes], signal );
	} finally {
		atlas.dispose();
	}
}
