import type { ReadProbeBakeSettings } from "./ReadProbeBakeSettings.ts";

export const ContinuousProbeMapBytes = 16 * 1024 * 1024;
const MaximumProbes = 64;
const MaximumCaptureEdge = 64;
const MaximumFacePixels = 6 * MaximumProbes * 32 ** 2;
const MaximumTrianglePasses = 6 * 2 * MaximumProbes * 4096;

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

/** Bounds geometry submitted for both capture passes on all six faces of every probe. */
export function CheckContinuousGeometryBudget( triangleCount: number, size: readonly number[] ): void {
	const probes = size.reduce( ( count, axis ) => count * axis, 1 );
	if ( triangleCount * probes * 6 * 2 > MaximumTrianglePasses ) {
		throw new RangeError( "This map exceeds the background lighting geometry budget. Reduce the probe grid or use Bake lighting." );
	}
}
