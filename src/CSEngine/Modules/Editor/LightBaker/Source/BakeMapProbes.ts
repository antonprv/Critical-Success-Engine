import { PublishProbeBake } from "./PublishProbeBake.ts";
import { SolveMapProbeGrid } from "./SolveMapProbeGrid.ts";

type SolveArgs = Parameters<typeof SolveMapProbeGrid>;
type PublishArgs = Parameters<typeof PublishProbeBake>;

/** Runs an explicit raster bake and publishes only after every probe is solved. */
export async function BakeMapProbes(
	renderer: SolveArgs[0], map: SolveArgs[1],
	options: {
		path: string;
		metadata: PublishArgs[1];
		grid: SolveArgs[2];
		capture: SolveArgs[3];
		fallback: SolveArgs[4];
		resolveAlbedo: SolveArgs[5];
		light: SolveArgs[6];
		signedRange: number;
		maxTextureSize: number;
	},
	signal?: AbortSignal,
) {
	const { grid, capture, fallback, resolveAlbedo, light } = options;
	const origin = grid.origin.clone();
	const spacing = grid.spacing.clone();
	const field = await SolveMapProbeGrid(
		renderer, map, { ...grid, origin, spacing }, capture, fallback, resolveAlbedo, light, signal,
	);
	return PublishProbeBake( options.path, options.metadata, field, {
		origin: origin.toArray(), spacing: spacing.toArray(), signedRange: options.signedRange,
	}, options.maxTextureSize, signal, field.depthMoments && {
		moments: field.depthMoments, far: capture.far,
	} );
}
