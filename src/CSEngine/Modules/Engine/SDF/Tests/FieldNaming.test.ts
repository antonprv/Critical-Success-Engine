// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import * as Sdf from "../Source/Index";
import * as Edits from "../Source/Edits/EditList";
import * as Field from "../Source/Field/SdfField";
import * as Program from "../Source/Field/SdfProgram";
import * as State from "../Source/Field/FieldState";

it.each( [
	[ Edits, "EditList", "CSSdfEditList" ],
	[ Field, "SdfField", "CSSdfField" ],
	[ Program, "SdfProgram", "CSSdfProgram" ],
	[ State, "FieldState", "CSSdfFieldState" ],
] as const )( "preserves direct and barrel constructor identity for %s %s",
	( api, legacy, canonical ) => {
		const previous = Reflect.get( api, legacy );
		expect( previous.name ).toBe( canonical );
		expect( Reflect.get( api, canonical ) ).toBe( previous );
		expect( Reflect.get( Sdf, legacy ) ).toBe( previous );
		expect( Reflect.get( Sdf, canonical ) ).toBe( previous );
	},
);

it(
	"loads the existing binary edit format and compiles canonical fields",
	() => {
		const source = new Sdf.EditList();
		source.Add( {
			Shape: Sdf.ESdfShape.Sphere,
			Position: [ 0, 0, 0 ],
			Params: [ 2, 0, 0, 0 ],
			MaterialId: 7,
		} );
		const bytes = source.Serialize();
		const header = new Uint32Array( bytes, 0, 4 );

		expect( Array.from( header ) ).toEqual( [ 0x46445343, 1, 1, 2 ] );

		const restored = Sdf.EditList.Deserialize( bytes );
		const field = new Sdf.SdfField( restored );
		const compiled = field.Compile();

		expect( restored.constructor.name ).toBe( "CSSdfEditList" );
		expect( field.constructor.name ).toBe( "CSSdfField" );
		expect( compiled.constructor.name ).toBe( "CSSdfProgram" );
		expect( compiled ).toBeInstanceOf( Sdf.SdfProgram );
		expect( new Uint8Array( restored.Serialize() ) )
			.toEqual( new Uint8Array( bytes ) );
		for ( const x of [ 0, 1, 2, 3 ] ) {
			expect( field.Distance( x, 0, 0 ) ).toBe( x - 2 );
			expect( compiled.Distance( x, 0, 0 ) ).toBe( x - 2 );
			expect( compiled.LastMaterial ).toBe( field.LastMaterial );
		}
	},
);
