import { Vector3 } from "three/webgpu";
import { RelightProbeCube } from "../../../Engine/CSRender/Source/RelightProbeFace.ts";
import type { ProbeField } from "../../../Engine/CSRender/Source/SampleProbeField.ts";
import { CaptureMaterialMapProbeCube } from "./CaptureMapProbe.ts";

import { ProbeDepthMoments } from "./ProbeDepthMoments.ts";

type CaptureArgs = Parameters<typeof CaptureMaterialMapProbeCube>;
type LightArgs = Parameters<typeof RelightProbeCube>;

/** Captures and relights a static Blender-basis grid, with X varying fastest. */
export async function SolveMapProbeGrid(
	renderer: CaptureArgs[0], map: CaptureArgs[1],
	grid: {
		readonly size: ProbeField["size"];
		readonly origin: Vector3;
		readonly spacing: Vector3;
		readonly band: ProbeField["band"];
	},
	capture: Omit<CaptureArgs[2], "position">,
	fallback: CaptureArgs[3], resolveAlbedo: CaptureArgs[4],
	light: { towardLight: LightArgs[2]; irradiance: LightArgs[3]; },
	signal?: AbortSignal,
	yieldBetweenProbes?: () => Promise<void>,
): Promise<ProbeField & { depthMoments?: readonly (Float32Array | undefined)[]; }> {
	signal?.throwIfAborted();
	const [width, height, depth] = grid.size;
	const origin = grid.origin.clone(), spacing = grid.spacing.clone();
	if ( grid.size.some( extent => !Number.isSafeInteger( extent ) || extent <= 0 )
		|| width * height * depth > 0xffffffff
		|| origin.toArray().some( value => !Number.isFinite( value ) )
		|| spacing.toArray().some( value => !Number.isFinite( value ) || value <= 0 ) ) {
		throw new RangeError( "Invalid map probe grid" );
	}
	const probes: (Float64Array | undefined)[] = [];
	const depthMoments: (Float32Array | undefined)[] | undefined = grid.band === 2 ? [] : undefined;
	const colors = new Map<string, Awaited<ReturnType<CaptureArgs[4]>>>();
	for ( let z = 0; z < depth; z++ ) {
		for ( let y = 0; y < height; y++ ) {
			for ( let x = 0; x < width; x++ ) {
				if ( yieldBetweenProbes && probes.length > 0 ) await yieldBetweenProbes();
				signal?.throwIfAborted();
				const position = new Vector3( x, y, z ).multiply( spacing ).add( origin );
				const faces = await CaptureMaterialMapProbeCube(
					renderer, map, { ...capture, position }, fallback, async ( material, abort ) => {
						if ( !colors.has( material ) ) {
							colors.set( material, (await resolveAlbedo( material, abort ))?.clone() );
						}
						return colors.get( material );
					}, signal,
				);
				const moments = depthMoments && ProbeDepthMoments( capture.size, faces );
				let backfaces = 0;
				for ( const { albedo } of faces ) {
					for ( let alpha = 3; alpha < albedo.length; alpha += 4 ) {
						if ( albedo[alpha] !== 0 && albedo[alpha] !== 255 ) {
							backfaces++;
							albedo[alpha] = 0;
						}
					}
				}
				// A majority of rays ending at backfaces indicates an enclosed probe.
				const enclosed = backfaces > 3 * capture.size ** 2;
				depthMoments?.push( enclosed ? undefined : moments );
				probes.push( enclosed ? undefined : RelightProbeCube(
					capture.size, faces, light.towardLight, light.irradiance, grid.band,
				) );
			}
		}
	}
	return { size: [width, height, depth], band: grid.band, probes, ...(depthMoments && { depthMoments }) };
}
