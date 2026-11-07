/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { GpuInstanceFloats, GpuInstanceTable } from "../Source/GpuInstanceTable";

const Identity = [
	1, 0, 0, 0,
	0, 1, 0, 0,
	0, 0, 1, 0,
	3, 4, 5, 1,
];

describe( "the GPU instance table", () => {
	it( "stores a slot and keeps the first matrix as the previous one", () => {
		const table = new GpuInstanceTable( 2 );

		expect( table.Dirty() ).toBeNull();
		table.Write( 1, Identity, [ 0.5, 0.25, 1 ], 7, 1.5 );
		const data = table.Data;
		const base = GpuInstanceFloats;

		expect( Array.from( data.subarray( base, base + 16 ) ) ).toEqual( Identity );
		expect( Array.from( data.subarray( base + 16, base + 32 ) ) ).toEqual( Identity );
		expect( Array.from( data.subarray( base + 32, base + 38 ) ) ).toEqual( [ 0.5, 0.25, 1, 1, 7, 1.5 ] );
		expect( table.Dirty() ).toEqual( { Start: base, Count: GpuInstanceFloats } );
		table.ClearDirty();
		expect( table.Dirty() ).toBeNull();
	} );

	it( "moves the current matrix into the previous one on the next write", () => {
		const table = new GpuInstanceTable( 1 );
		const moved = Identity.slice();

		moved[12] = 9;
		table.Write( 0, Identity, [ 1, 1, 1 ], 0, 0 );
		table.ClearDirty();
		table.Write( 0, moved, [ 1, 0, 0 ], 3, 2 );
		const data = table.Data;

		expect( Array.from( data.subarray( 0, 16 ) ) ).toEqual( moved );
		expect( Array.from( data.subarray( 16, 32 ) ) ).toEqual( Identity );
		expect( data[36] ).toBe( 3 );
		expect( data[37] ).toBe( 2 );
		expect( table.Dirty() ).toEqual( { Start: 0, Count: GpuInstanceFloats } );
	} );

	it( "grows and reports one span across the slots that changed", () => {
		const table = new GpuInstanceTable( 1 );

		table.Write( 0, Identity, [ 0, 0, 0 ], 0, 0 );
		table.Write( 2, Identity, [ 0, 0, 0 ], 0, 0 );
		table.ClearDirty();
		table.Write( 3, Identity, [ 0, 0, 0 ], 1, 4 );
		expect( table.Capacity ).toBeGreaterThanOrEqual( 4 );
		expect( table.Data[12] ).toBe( 3 );
		expect( table.Dirty() ).toEqual( {
			Start: 3 * GpuInstanceFloats,
			Count: GpuInstanceFloats,
		} );
		table.Write( 1, Identity, [ 0, 0, 0 ], 0, 0 );
		expect( table.Dirty() ).toEqual( {
			Start: GpuInstanceFloats,
			Count: 3 * GpuInstanceFloats,
		} );
	} );
} );
