// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FCpuSampleProfile } from "./CseTrace";

/**
 * A sampled call-tree node; times are estimates, not instrumented call
 * durations.
 */
export interface FCpuTreeNode {
	Thread: string;
	Id: number;
	Parent: number | null;
	Depth: number;
	Name: string;
	Url: string;
	Line: number;
	Column: number;
	SelfMs: number;
	TotalMs: number;
	Samples: number;
}

interface FIndexedProfile {
	samples: FCpuSampleProfile["Profile"]["samples"];
	deltas: FCpuSampleProfile["Profile"]["timeDeltas"];
	nodes: FCpuSampleProfile["Profile"]["nodes"];
	parents: Map<number, number | null>;
	children: Map<number, number[]>;
	starts: number[];
	ends: number[];
	rows: Map<number, FCpuTreeNode>;
}

const indexed = new WeakMap<object, FIndexedProfile>();

function IndexOf(
	thread: string,
	profile: FCpuSampleProfile["Profile"],
): FIndexedProfile {
	const known = indexed.get( profile );

	if ( known
		&& known.samples === profile.samples
		&& known.deltas === profile.timeDeltas
		&& known.nodes === profile.nodes ) {
		return known;
	}
	const parents = new Map<number, number | null>();
	const children = new Map<number, number[]>();
	const rows = new Map<number, FCpuTreeNode>();

	for ( const node of profile.nodes ) {
		rows.set( node.id, {
			Thread: thread, Id: node.id, Parent: null, Depth: 0,
			Name: node.callFrame.functionName, Url: node.callFrame.url,
			Line: node.callFrame.lineNumber + 1,
			Column: node.callFrame.columnNumber + 1,
			SelfMs: 0, TotalMs: 0, Samples: 0,
		} );
		children.set( node.id, node.children ?? [] );
		parents.set( node.id, null );
	}
	for ( const [id, childIds] of children ) {
		for ( const child of childIds ) {
			if ( parents.get( child ) === null
				&& rows.has( child ) ) {
				parents.set( child, id );
			}
		}
	}
	const starts: number[] = [];
	const ends: number[] = [];
	let at = profile.startTime;
	const count = profile.samples?.length ?? 0;

	for ( let i = 0; i < count; i++ ) {
		at += profile.timeDeltas?.[i] ?? 0;
		starts.push( at );
		ends.push( at + ( profile.timeDeltas?.[i + 1] ?? 0 ) );
	}
	const next: FIndexedProfile = {
		samples: profile.samples,
		deltas: profile.timeDeltas,
		nodes: profile.nodes,
		parents,
		children,
		starts,
		ends,
		rows,
	};
	indexed.set( profile, next );
	return next;
}

function FirstOverlapping( ends: readonly number[], start: number ): number {
	let low = 0;
	let high = ends.length;

	while ( low < high ) {
		const mid = ( low + high ) >> 1;

		if ( ends[mid]! <= start ) {
			low = mid + 1;
		}
		else {
			high = mid;
		}
	}
	return low;
}

/**
 * Summarize the sampled stack tree. A sample owns the interval to the next
 * sample. The call graph and sample times are indexed, so a later frame reads
 * only the samples that overlap it.
 */
export function CpuTree(
	profiles: FCpuSampleProfile[],
	window?: { StartUs: number; EndUs: number; },
): FCpuTreeNode[] {
	const result: FCpuTreeNode[] = [];

	for ( const { Thread, Profile } of profiles ) {
		const index = IndexOf( Thread, Profile );
		const self = new Map<number, { Ms: number; Samples: number; }>();
		const from = window
			? FirstOverlapping( index.ends, window.StartUs )
			: 0;
		const last = index.starts.length;

		for ( let i = from; i < last; i++ ) {
			const at = index.starts[i]!;
			const end = index.ends[i]!;

			if ( window && at >= window.EndUs ) {
				break;
			}
			const duration = window
				? Math.max(
					0,
					Math.min( end, window.EndUs ) - Math.max(
						at,
						window.StartUs,
					),
				)
				: end - at;
			const id = Profile.samples![i]!;

			if ( index.rows.has( id ) && ( !window || duration > 0 ) ) {
				const hit = self.get( id ) ?? { Ms: 0, Samples: 0 };
				hit.Ms += duration / 1000;
				hit.Samples += 1;
				self.set( id, hit );
			}
		}
		const made = new Map<number, FCpuTreeNode>();
		const live = new Set<number>();

		for ( const id of self.keys() ) {
			let up: number | null = id;

			while ( up !== null && !live.has( up ) ) {
				live.add( up );
				const parent: number | null = index.parents.get( up ) ?? null;

				if ( parent === null || parent === up ) {
					break;
				}
				up = parent;
			}
		}
		const copy = ( id: number ): FCpuTreeNode => {
			const row = index.rows.get( id )!;
			const hit = self.get( id );
			const node: FCpuTreeNode = {
				...row, Parent: index.parents.get( id ) ?? null, Depth: 0,
				SelfMs: hit?.Ms ?? 0, TotalMs: 0, Samples: hit?.Samples ?? 0,
			};
			made.set( id, node );
			return node;
		};
		const roots = [...index.rows.keys()].filter(
			( id ) => ( index.parents.get( id ) ?? null ) === null
				&& live.has( id ),
		).reverse();
		const stack = [...roots];
		const ordered: FCpuTreeNode[] = [];
		const visited = new Set<number>();

		while ( stack.length > 0 ) {
			const id = stack.pop()!;

			if ( visited.has( id ) || !live.has( id ) ) {
				continue;
			}
			visited.add( id );
			const node = copy( id );
			const parentId = index.parents.get( id ) ?? null;

			if ( parentId !== null ) {
				node.Depth = made.get( parentId )!.Depth + 1;
			}
			ordered.push( node );
			for ( const child of [
				...index.children.get( id )!,
			].reverse() ) {
				if ( ( index.parents.get( child ) ?? null ) === id ) {
					stack.push( child );
				}
			}
		}
		for ( let i = ordered.length - 1; i >= 0; i-- ) {
			const row = ordered[i]!;
			row.TotalMs += row.SelfMs;
			if ( row.Parent !== null ) {
				made.get( row.Parent )!.TotalMs += row.TotalMs;
			}
		}
		result.push( ...ordered.filter( ( row ) => row.TotalMs > 0 ) );
	}
	return result;
}

/** @deprecated Use FCpuTreeNode. */
export type { FCpuTreeNode as CpuTreeNode };
