// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { CpuTree } from "../Source/Engine/Diagnostics/CpuSamples";
import type { FCpuSampleProfile } from "../Source/Engine/Diagnostics/CseTrace";

describe( "sampled CPU call trees", () => {
	it( "clips sample intervals at both frame boundaries", () => {
		const profile: FCpuSampleProfile = { Thread: "Render", Profile: {
			startTime: 1000, endTime: 6000,
			nodes: [
				{
					id: 1,
					callFrame: {
						functionName: "Draw",
						url: "x.js",
						lineNumber: 0,
						columnNumber: 0,
					},
				},
			],
			samples: [1, 1, 1], timeDeltas: [0, 2000, 2000],
		} };
		expect( CpuTree( [profile], { StartUs: 2000, EndUs: 4000 } )[0] )
			.toMatchObject( { SelfMs: 2, TotalMs: 2, Samples: 2 } );
		expect( CpuTree( [profile], { StartUs: 5000, EndUs: 6000 } ) )
			.toEqual( [] );
	} );
	it(
		"accumulates self and inclusive time by call path, with coordinates",
		() => {
			const node = ( id: number, children?: number[] ) => ( {
				id,
				callFrame: {
					functionName: `f${ id }`,
					url: `x${ id }.js`,
					lineNumber: id,
					columnNumber: id + 1,
				}, ...( children ? { children } : {} ),
			} );
			const profile: FCpuSampleProfile = { Thread: "Render", Profile: {
				startTime: 0, endTime: 10000,
				nodes: [
					node( 1, [2, 3, 77, 2] ),
					node( 2, [4] ),
					node( 3 ),
					node( 4 ),
				],
				samples: [4, 2, 3, 99, 3],
				timeDeltas: [0, 1000, 2000, 3000, 4000],
			} };
			const rows = CpuTree( [profile] );

			expect(
				rows.map(
					( row ) => (
						[
							row.Id,
							row.Parent,
							row.Depth,
							row.SelfMs,
							row.TotalMs,
							row.Samples,
						]
					),
				),
			)
				.toEqual(
					[
						[1, null, 0, 0, 6, 0],
						[2, 1, 1, 2, 3, 1],
						[4, 2, 2, 1, 1, 1],
						[3, 1, 1, 3, 3, 2],
					],
				);
			expect( rows[2] )
				.toMatchObject(
					{
						Thread: "Render",
						Name: "f4",
						Url: "x4.js",
						Line: 5,
						Column: 6,
					},
				);
			expect( CpuTree( [profile] ) ).toEqual( rows );
		},
	);

	it(
		"accepts absent sampling data, unvisited cycles and empty profiles",
		() => {
			const node = {
				id: 1,
				callFrame: {
					functionName: "",
					url: "",
					lineNumber: -1,
					columnNumber: -1,
				},
			};
			const profile: FCpuSampleProfile = {
				Thread: "Main",
				Profile: { startTime: 0, endTime: 0, nodes: [node] },
			};

			expect( CpuTree( [] ) ).toEqual( [] );
			expect( CpuTree( [profile] ) ).toEqual( [] );
			profile.Profile.samples = [1, 1];
			expect( CpuTree( [profile] ) ).toEqual( [] );
			profile.Profile.timeDeltas = [0, 1000];
			profile.Profile.nodes = [{ ...node, children: [1] }];
			expect( CpuTree( [profile] ) ).toEqual( [] );
		},
	);
} );
