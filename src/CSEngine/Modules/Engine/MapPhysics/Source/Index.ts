import { IsArrivalClear } from "../../../../Core/Source/Modules/Physics/ArrivalClearance";
import {
	ExpandCompiledLevelTriangles, type CompiledLevelGeometry,
} from "../../CompiledMaps/Source/Index.ts";
import type { TransitionEndpoint } from "../../LevelTransitions/Source/Index.ts";

/** Build the clearance callback for an anchored player transition. */
export function CreateMapArrivalClearance(
	resolveGeometry: (
		endpoint: TransitionEndpoint, signal: AbortSignal,
	) => CompiledLevelGeometry | Promise<CompiledLevelGeometry>,
	radius: number, approachHeight: number,
) {
	if ( !Number.isFinite( radius ) || radius <= 0
		|| !Number.isFinite( approachHeight ) || approachHeight <= 0 ) {
		throw new RangeError( "Invalid arrival sweep dimensions" );
	}
	return async (
		_actorId: string, endpoint: TransitionEndpoint,
		position: readonly [number, number, number], signal: AbortSignal,
	): Promise<boolean> => {
		signal.throwIfAborted();
		const geometry = await resolveGeometry( endpoint, signal );
		signal.throwIfAborted();
		if ( geometry.LevelId !== endpoint.LocationId ) {
			throw new Error( "Arrival geometry belongs to another location" );
		}
		const [x, y, z] = position;
		return IsArrivalClear( {
			vertices: ExpandCompiledLevelTriangles( geometry ),
			origin: [x, y, z + approachHeight],
			direction: [0, 0, -1],
			distance: approachHeight,
			radius,
		}, signal );
	};
}
