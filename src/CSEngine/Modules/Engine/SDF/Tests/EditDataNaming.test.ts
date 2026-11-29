// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";
import * as Sdf from "../Source/Index";

const Cases = [
	[ "SdfEdit.ts", "SdfEdit" ],
	[ "SdfEdit.ts", "SdfEditInit" ],
	[ "SdfDynamicEdits.ts", "SdfDynamicEdit" ],
	[ "SdfDynamicEdits.ts", "SdfDynamicInit" ],
	[ "SdfSplat.ts", "SdfSplatInit" ],
	[ "SdfCurve.ts", "SdfCurveInit" ],
] as const;

it.each( Cases )( "declares canonical data in %s: %s", ( file, legacy ) => {
	const path = resolve( import.meta.dirname, "../Source/Edits", file );
	const source = ts.createSourceFile(
		path, readFileSync( path, "utf8" ), ts.ScriptTarget.Latest, true,
	);
	const canonical = "F" + legacy;
	const declarations = source.statements.filter(
		node => ts.isInterfaceDeclaration( node )
			|| ts.isTypeAliasDeclaration( node ),
	);
	const declaration = declarations.find( c => c.name.text === canonical );
	const alias = declarations.find( c => c.name.text === legacy );

	expect( declaration ).toBeDefined();
	expect( declaration!.modifiers?.some(
		m => m.kind === ts.SyntaxKind.ExportKeyword,
	) ).toBe( true );
	expect( alias && ts.isTypeAliasDeclaration( alias ) ).toBe( true );
	expect( alias && ts.isTypeAliasDeclaration( alias )
		&& alias.type.getText( source ) ).toBe( canonical );
	expect( Reflect.has( Sdf, canonical ) ).toBe( false );
	expect( Reflect.has( Sdf, legacy ) ).toBe( false );
} );

it( "keeps the 64-byte edit ABI independent of its type name", () => {
	const edit = new Sdf.CSSdfEditList().Add( {
		Shape: Sdf.ESdfShape.Torus, Op: Sdf.ESdfOp.SmoothSubtract,
		Position: [ 1.5, -2, 3 ], Scale: 2,
		Rotation: [ 0, 0, 0, 1 ], Params: [ 1, 0.25, 0, 0 ],
		SmoothK: 0.5, MaterialId: 0xfffe,
		Flags: Sdf.ESdfEditFlags.Preview | Sdf.ESdfEditFlags.Muted,
		PhysicsMode: Sdf.ESdfPhysicsMode.Sensor,
		Group: 3, Layer: 32, Mask: 165,
	} );
	const buffer = new ArrayBuffer( Sdf.EDIT_BYTES );
	const floats = new Float32Array( buffer );
	const words = new Uint32Array( buffer );

	Sdf.PackEdit( edit, floats, words, 0 );
	expect( buffer.byteLength ).toBe( 64 );
	expect( Array.from( words ) ).toEqual( [
		0x3fc00000, 0xc0000000, 0x40400000, 0x40000000,
		0, 0, 0, 0x3f800000, 0x3f800000, 0x3e800000, 0, 0,
		0xfffe3c44, 0x3f000000, 0xa5200003, 1,
	] );
	expect( Sdf.UnpackEdit( edit.Id, floats, words, 0 ) ).toEqual( edit );
} );
