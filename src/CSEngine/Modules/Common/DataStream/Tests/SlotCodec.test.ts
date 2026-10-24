// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import {
	LocalAreas, ReadValue, SlotReader, SlotWriter, WriteValue,
} from "../Source/Index.ts";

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

	it(
		"values without a schema: their kind, then the value, read back as "
			+ "plain data",
		() => {
			const writer = new SlotWriter( LocalAreas() );
			const value = {
				N: 1.5, B: true, S: "s", Bytes: Uint8Array.of( 4 ),
				List: [ 1, [ "x" ], null ], Map: { Deep: { X: undefined } },
			};

			WriteValue( writer, value );
			// a bigint: a number; a Map: a map
			WriteValue( writer, 7n );
			WriteValue( writer, new Map( [ [ "K", 1 ] ] ) );
			const reader = new SlotReader( writer.Areas );

			expect( ReadValue( reader ) ).toEqual( {
				...value, Map: { Deep: {} },
			} );
			expect( ReadValue( reader ) ).toBe( 7 );
			expect( ReadValue( reader ) ).toEqual( { K: 1 } );
			expect( () => WriteValue( writer, () => 1 ) )
				.toThrow( "a function is not plain data" );
		},
	);

	it(
		"a batch on its own, embedded in other areas and read back out, "
			+ "growing them",
		() => {
			const inner = new SlotWriter( LocalAreas() );

			inner.Number( 5 );
			inner.String( "y".repeat( 300 ) );
			inner.Blob( new Uint8Array( 300 ).fill( 9 ) );
			const batch = inner.ToBatch();

			expect( [ batch.Numbers.length, batch.Chars.length ] )
				.toEqual( [ 3, 300 ] );
			expect( [ ...new SlotReader( batch ).Numbers( 2 ) ] )
				.toEqual( [ 5, 300 ] );
			const outer = new SlotWriter( LocalAreas() );

			outer.String( "before" );
			for ( let i = 0; i < 70; i++ ) {
				outer.Append( batch );
			}
			const reader = new SlotReader( outer.Areas );

			expect( reader.String() ).toBe( "before" );
			for ( let i = 0; i < 70; i++ ) {
				const back = new SlotReader( reader.Batch() );

				expect(
					[ back.Number(), back.String().length, back.Blob()[299] ],
				)
					.toEqual( [ 5, 300, 9 ] );
			}
		},
	);
} );
