// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import {
	PhysicsPoseBindings,
} from "../Source/Workers/Render/PhysicsPoseBindings";

describe( "ordered physics pose bindings", () => {
	it( "requires identity, version, world, and both lower time bounds", () => {
		const bindings = new PhysicsPoseBindings();
		const record = new Float64Array( [0, 42, 7, 3, 70, 2, 1] );

		bindings.Update( new Float64Array( 0 ), 0 );
		expect( bindings.CanSample( 0, 42, 7, 3, 2, 70 ) ).toBe( false );
		bindings.Update( record, 1 );
		expect( bindings.CanSample( 0, 42, 7, 3, 2, 70 ) ).toBe( true );
		expect( bindings.CanSample( 0, 42, 7, 3, 2.5, 70.5 ) ).toBe( true );
		expect( bindings.CanSample( 0, 41, 7, 3, 2.5, 70.5 ) ).toBe( false );
		expect( bindings.CanSample( 0, 42, 6, 3, 2.5, 70.5 ) ).toBe( false );
		expect( bindings.CanSample( 0, 42, 7, 2, 2.5, 70.5 ) ).toBe( false );
		expect( bindings.CanSample( 0, 42, 7, 3, 2, 69.99 ) ).toBe( false );
		expect( bindings.CanSample( 0, 42, 7, 3, 1.99, 70 ) ).toBe( false );
		expect( bindings.CanSample( 0, 42, 7, 3, NaN, 70 ) ).toBe( false );
		expect( bindings.CanSample( 0, 42, 7, 3, 2, NaN ) ).toBe( false );
		expect( bindings.EntityId( 0 ) ).toBe( 42 );
		bindings.Update( new Float64Array( [200, 99, 8, 3, 71, 3, 1] ), 1 );
		expect( bindings.EntityId( 200 ) ).toBe( 99 );
		expect( bindings.EntityId( 999 ) ).toBeUndefined();
		expect( bindings.CanSample( 0, 42, 7, 3, 2, 70 ) ).toBe( true );
		record.fill( 0 ); // The transferred input can be returned immediately.
		expect( bindings.EntityId( 0 ) ).toBe( 42 );
		bindings.Clear();
		expect( bindings.IsConfirmed( 0 ) ).toBe( false );
		expect( bindings.IsConfirmed( 200 ) ).toBe( false );
	} );

	it(
		"applies pending, disabled, and recycled bindings in message order",
		() => {
			const bindings = new PhysicsPoseBindings();
			const update = ( values: number[] ): void => (
				bindings.Update( new Float64Array( values ), 1 )
			);

			for ( const record of [
				[0, 42, 7, 3, 70, 2, 0],
				[0, 42, 0, 3, 70, 2, 1],
				[0, 42, 7, 0, 70, 2, 1],
				[0, 42, 7, 3, -1, 2, 1],
				[0, 42, 7, 3, 70, -1, 1],
			] ) {
				update( record );
				expect( bindings.IsConfirmed( 0 ) ).toBe( false );
			}
			update( [0, 42, 7, 3, 70, 2, 1] );
			update( [0, 42, 8, 0, -1, -1, 1] ); // Teleport pending.
			expect( bindings.CanSample( 0, 42, 7, 3, 3, 71 ) ).toBe( false );
			update( [0, 99, 9, 3, 71, 3, 1] ); // Recycled slot.
			expect( bindings.CanSample( 0, 42, 7, 3, 3, 71 ) ).toBe( false );
			expect( bindings.CanSample( 0, 99, 9, 3, 3, 71 ) ).toBe( true );
		},
	);
} );
