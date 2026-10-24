// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { LocalAreas, SlotReader, SlotWriter } from "../Source/Index.ts";

describe( "the slot codec (typed areas, no encoding)", () => {
	it(
		"reads back every kind of value in the order written, growing its "
			+ "areas",
		() => {
			const areas = LocalAreas();
			const writer = new SlotWriter( areas );
			const long = "x".repeat( 20_000 );

			writer.Number( 1.5 );
			writer.Bool( true );
			writer.Bool( false );
			writer.String( "héllo" );
			writer.String( long );
			writer.Blob( Uint8Array.of( 1, 2, 3 ) );
			writer.Blob( new Uint8Array( 300 ).fill( 7 ) );
			writer.Vec3( { X: 1, Y: 2, Z: 3 } );
			writer.Quat( { X: 0, Y: 1, Z: 0, W: 0 } );
			expect( writer.Present( null ) ).toBe( false );
			expect( writer.Present( 0 ) ).toBe( true );
			writer.Number( 3 );
			for ( let i = 0; i < 100; i++ ) {
				writer.Number( i );
			}
			expect( [ writer.NumberCount, writer.CharCount, writer.ByteCount ] )
				.toEqual( [ 117, 5 + long.length, 303 ] );

			const reader = new SlotReader( areas );

			expect( [ reader.Number(), reader.Bool(), reader.Bool() ] )
				.toEqual( [ 1.5, true, false ] );
			expect( reader.String() ).toBe( "héllo" );
			expect( reader.String() ).toBe( long );
			expect( [ ...reader.Blob() ] ).toEqual( [ 1, 2, 3 ] );
			expect( reader.Blob().length ).toBe( 300 );
			expect( [ reader.Number(), reader.Number(), reader.Number() ] )
				.toEqual( [ 1, 2, 3 ] );
			expect(
				[
					reader.Number(),
					reader.Number(),
					reader.Number(),
					reader.Number(),
				],
			).toEqual( [ 0, 1, 0, 0 ] );
			expect( [ reader.Bool(), reader.Bool() ] )
				.toEqual( [ false, true ] );
			expect( reader.Array( () => reader.Number() ) )
				.toEqual( [ 0, 1, 2 ] );

			// written again from the start, read again from the start
			writer.Reset();
			writer.String( "again" );
			expect( new SlotReader( areas ).Reset()
				.String() ).toBe( "again" );
			expect( writer.Reset( LocalAreas() ).NumberCount ).toBe( 0 );
		},
	);
} );
