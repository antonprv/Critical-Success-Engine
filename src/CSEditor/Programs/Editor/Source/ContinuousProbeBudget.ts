import type { ReadProbeBakeSettings } from "./ReadProbeBakeSettings.ts";

export const ContinuousProbeMapBytes = 16 * 1024 * 1024;
const MaximumProbes = 64;
const MaximumCaptureEdge = 64;
const MaximumFacePixels = 6 * MaximumProbes * 32 ** 2;

/** Bounds the work admitted for one background region before allocating renderer resources. */
export function CheckContinuousProbeBudget(
	settings: Pick<ReturnType<typeof ReadProbeBakeSettings>, "grid" | "capture">,
): void {
	const [x, y, z] = settings.grid.size;
	const probes = x * y * z;
	const edge = settings.capture.size;
	if (probes > MaximumProbes || edge > MaximumCaptureEdge || probes * 6 * edge ** 2 > MaximumFacePixels) {
		throw new RangeError("This region exceeds the background lighting budget. Reduce the grid or capture size, or use Bake lighting.");
	}
}
