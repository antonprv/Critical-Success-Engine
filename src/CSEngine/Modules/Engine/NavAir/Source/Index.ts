import type {
	NavigationPoint, NavigationProfile, NavigationProvider,
} from "../../Navigation/Source/Index.ts";

/** A directed roadmap edge between waypoint indices. */
export type FAirLink = readonly [number, number];

export interface FAirRoadmap {
	readonly WorldSpace: string;
	readonly RegionRevision: number;
	readonly Points: readonly NavigationPoint[];
	readonly Links: readonly FAirLink[];
}

/** Tests the full swept shape represented by the profile along a segment. */
export type AirSweep = (
	from: NavigationPoint,
	to: NavigationPoint,
	profile: NavigationProfile,
) => "Clear" | "Blocked" | "WaitingForData";

/** Searches a fixed roadmap using the supplied clearance snapshot. */
export function CreateAirProvider(
	roadmap: FAirRoadmap, sweep: AirSweep,
): NavigationProvider {
	const { WorldSpace, RegionRevision } = roadmap;
	const points = roadmap.Points.map( ( point ) => (
		Object.freeze( [...point] as [number, number, number] )
	) );
	const links = points.map( () => [] as number[] );

	for ( const [from, to] of roadmap.Links ) {
		if ( !Number.isInteger( from ) || !Number.isInteger( to )
			|| links[from] === undefined || points[to] === undefined ) {
			throw new RangeError( "Air roadmap link references an invalid waypoint" );
		}
		links[from].push( to );
	}

	return ( request, signal ) => {
		signal.throwIfAborted();
		if ( request.WorldSpace !== WorldSpace
			|| request.RegionRevision !== RegionRevision ) {
			return { State: "WaitingForData" };
		}
		const start = points.length;
		const goal = start + 1;
		const positions = [...points, request.Start, request.Goal];
		const queue = [start];
		const parent = new Map<number, number>( [[start, start]] );
		let missing = false;

		for ( const from of queue ) {
			signal.throwIfAborted();
			const neighbours = from === start ? points.keys() : links[from]!;

			for ( const to of [goal, ...neighbours] ) {
				if ( parent.has( to ) ) {
					continue;
				}
				const outcome = sweep(
					positions[from]!, positions[to]!, request.Profile,
				);
				missing ||= outcome === "WaitingForData";
				if ( outcome !== "Clear" ) {
					continue;
				}
				parent.set( to, from );
				if ( to === goal ) {
					const path = [positions[goal]!];
					let current = from;

					while ( current !== start ) {
						path.push( positions[current]! );
						current = parent.get( current )!;
					}
					path.push( request.Start );

					return { State: "Ready", Points: path.reverse() };
				}
				queue.push( to );
			}
		}
		return { State: missing ? "WaitingForData" : "Unreachable" };
	};
}

/** @deprecated Use FAirLink. */
export type { FAirLink as AirLink };
/** @deprecated Use FAirRoadmap. */
export type { FAirRoadmap as AirRoadmap };
