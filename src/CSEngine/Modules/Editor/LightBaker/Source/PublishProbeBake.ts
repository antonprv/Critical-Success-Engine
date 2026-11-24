import { EncodeProbeBake } from "./EncodeProbeBake.ts";
import type { ProbeField } from "../../../Engine/CSRender/Source/SampleProbeField.ts";
import type { BakedProbeField } from "../../../Engine/BakedLighting/Source/Index.ts";
import { PublishLightingBake } from "./PublishLightingBake.ts";

/** Publishes a solved probe grid in the signed RGBA8 format shared by all backends. */
export async function PublishProbeBake(
	path: string,
	inputs: Omit<Parameters<typeof PublishLightingBake>[1], "probeField">,
	field: ProbeField,
	grid: Pick<BakedProbeField, "origin" | "spacing" | "signedRange">,
	maxTextureSize: number,
	signal?: AbortSignal,
	depth?: { moments: readonly (Float32Array | undefined)[]; far: number; },
) {
	signal?.throwIfAborted();
	const textures = EncodeProbeBake( field, grid.signedRange, maxTextureSize, depth?.moments );
	return PublishLightingBake( path, {
		...inputs,
		probeField: { ...grid, size: field.size, band: field.band, textureIndex: 0,
			...(depth && { depth: { textureIndex: 1, far: depth.far } }),
		},
	}, textures, signal );
}
