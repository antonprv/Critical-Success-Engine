import { PublishLightingBake } from "./PublishLightingBake.ts";
import { RenderMapProbeBake, type FMapProbeBakeOptions } from "./RenderMapProbeBake.ts";

type RenderArgs = Parameters<typeof RenderMapProbeBake>;
type Metadata = Omit<Parameters<typeof PublishLightingBake>[1], "probeField">;

/** Runs an explicit raster bake and publishes only after every probe is solved. */
export async function BakeMapProbes(
	renderer: RenderArgs[0], map: RenderArgs[1],
	options: FMapProbeBakeOptions & { path: string; metadata: Metadata; },
	signal?: AbortSignal,
) {
	const { textures, probeField } = await RenderMapProbeBake( renderer, map, options, signal );
	return PublishLightingBake(
		options.path, { ...options.metadata, probeField }, textures, signal,
	);
}
