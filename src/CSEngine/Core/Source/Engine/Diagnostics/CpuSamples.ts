// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CpuSampleProfile } from "./CseTrace";

/**
 * A sampled call-tree node; times are estimates, not instrumented call
 * durations.
 */
export interface CpuTreeNode {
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

/**
 * Summarize the sampled stack tree. A sample owns the interval to the next
 * sample.
 */
export function CpuTree(
	profiles: CpuSampleProfile[],
	window?: { StartUs: number; EndUs: number; },
): CpuTreeNode[] {
	const result: CpuTreeNode[] = [];

	for ( const { Thread, Profile } of profiles ) {
		const nodes = new Map<number, CpuTreeNode>();
		const children = new Map<number, number[]>();

		for ( const node of Profile.nodes ) {
			nodes.set( node.id, {
				Thread, Id: node.id, Parent: null, Depth: 0,
				Name: node.callFrame.functionName, Url: node.callFrame.url,
				Line: node.callFrame.lineNumber + 1,
				Column: node.callFrame.columnNumber + 1,
				SelfMs: 0, TotalMs: 0, Samples: 0,
			} );
			children.set( node.id, node.children ?? [] );
		}
		for ( const [id, childIds] of children ) {
			for ( const child of childIds ) {
				const row = nodes.get( child );

				if ( row && row.Parent === null ) {
					row.Parent = id;
				}
			}
		}
		let at = Profile.startTime;

		for ( let i = 0; i < ( Profile.samples?.length ?? 0 ); i++ ) {
			at += Profile.timeDeltas?.[i] ?? 0;
			const row = nodes.get( Profile.samples![i]! );
			const end = at + ( Profile.timeDeltas?.[i + 1] ?? 0 );
			const duration = window
				? Math.max(
					0,
					Math.min( end, window.EndUs ) - Math.max(
						at,
						window.StartUs,
					),
				)
				: end - at;

			if ( row && ( !window || duration > 0 ) ) {
				row.SelfMs += duration / 1000;
				row.Samples++;
			}
		}
		const stack = [...nodes.values()].filter(
			( row ) => row.Parent === null,
		)
			.reverse();
		const ordered: CpuTreeNode[] = [];
		const visited = new Set<number>();

		while ( stack.length > 0 ) {
			const row = stack.pop()!;

			if ( visited.has( row.Id ) ) {
				continue;
			}
			visited.add( row.Id );
			ordered.push( row );
			for ( const id of [...children.get( row.Id )!].reverse() ) {
				const child = nodes.get( id );

				if ( child && child.Parent === row.Id ) {
					child.Depth = row.Depth + 1;
					stack.push( child );
				}
			}
		}
		for ( let i = ordered.length - 1; i >= 0; i-- ) {
			const row = ordered[i]!;
			row.TotalMs += row.SelfMs;
			if ( row.Parent !== null ) {
				nodes.get( row.Parent )!.TotalMs += row.TotalMs;
			}
		}
		result.push( ...ordered.filter( ( row ) => row.TotalMs > 0 ) );
	}
	return result;
}
