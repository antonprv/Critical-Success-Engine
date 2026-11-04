// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { Strafe } from "../Perf/Motion.mjs";

describe( "performance input replay", () => {
	it( "alternates keys and releases them between intervals", async () => {
		let now = 0;
		const page = {
			keyboard: { down: vi.fn(), up: vi.fn() },
			waitForTimeout: vi.fn( async ( ms: number ) => {
				now += ms;
			} ),
		};
		await Strafe( page, 1250, () => now );
		expect( page.keyboard.down.mock.calls )
			.toEqual( [["KeyA"], ["KeyD"], ["KeyA"]] );
		expect( page.keyboard.up.mock.calls )
			.toEqual( page.keyboard.down.mock.calls );
		expect( page.waitForTimeout.mock.calls )
			.toEqual( [[500], [500], [250]] );
		await Strafe( page, 0 );
		expect( page.keyboard.down ).toHaveBeenCalledTimes( 3 );
		await expect( Strafe( page, -1 ) ).rejects.toThrow( RangeError );
		await expect( Strafe( page, NaN ) ).rejects.toThrow( RangeError );
	} );

	it( "releases the key when a page fails during playback", async () => {
		const page = {
			keyboard: { down: vi.fn(), up: vi.fn() },
			waitForTimeout: vi.fn()
				.mockRejectedValue( new Error( "page closed" ) ),
		};
		await expect( Strafe( page, 500 ) ).rejects.toThrow( "page closed" );
		expect( page.keyboard.up ).toHaveBeenCalledWith( "KeyA" );
	} );
} );
