import { EncodeProbeBake } from "./EncodeProbeBake.ts";
import { SolveMapProbeGrid } from "./SolveMapProbeGrid.ts";

type SolveArgs = Parameters<typeof SolveMapProbeGrid>;

export interface FMapProbeBakeOptions {
	grid: SolveArgs[2];
	capture: SolveArgs[3];
	fallback: SolveArgs[4];
	resolveAlbedo: SolveArgs[5];
	light: SolveArgs[6];
	signedRange: number;
	maxTextureSize: number;
	yieldCapture?: () => Promise<void>;
}

/** Captures and encodes probe assets without requiring filesystem access. */
export async function RenderMapProbeBake(
	renderer: SolveArgs[0], map: SolveArgs[1], options: FMapProbeBakeOptions,
	signal?: AbortSignal,
) {
	const { grid, capture, fallback, resolveAlbedo, light, signedRange, maxTextureSize } = options;
	const origin = grid.origin.clone();
	const spacing = grid.spacing.clone();
	const field = await SolveMapProbeGrid(
		renderer, map, { ...grid, origin, spacing }, capture, fallback, resolveAlbedo, light, signal,
		options.yieldCapture,
	);
	signal?.throwIfAborted();
	const textures = EncodeProbeBake( field, signedRange, maxTextureSize, field.depthMoments );
	return { textures, probeField: {
		size: field.size, band: field.band, origin: origin.toArray(), spacing: spacing.toArray(),
		signedRange, textureIndex: 0,
		...(field.depthMoments && { depth: { textureIndex: 1, far: capture.far } }),
	} };
}

/** @deprecated Use FMapProbeBakeOptions. */
export type { FMapProbeBakeOptions as MapProbeBakeOptions };
