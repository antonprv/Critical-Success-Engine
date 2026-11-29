// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";
import * as Sdf from "../Source/Index";

const Cases = [
	[
		"Field/BaseDescriptor.ts",
		"SdfBaseDescriptor",
		"FSdfBaseDescriptor",
		true,
	],
	[
		"Field/BaseLayers.ts",
		"NoiseTerrainOptions",
		"FSdfNoiseTerrainOptions",
		true,
	],
	[ "Field/Fractal.ts", "MandelbulbOptions", "FSdfMandelbulbOptions", true ],
	[
		"Field/Formula/FormulaBase.ts",
		"FormulaParams",
		"FSdfFormulaParams",
		true,
	],
	[
		"Field/Formula/FormulaBase.ts",
		"FormulaBaseOptions",
		"FSdfFormulaBaseOptions",
		true,
	],
	[
		"Field/Formula/FormulaJs.ts",
		"FractalFrameOptions",
		"FSdfFractalFrameOptions",
		true,
	],
	[ "Field/Formula/FormulaJs.ts", "FractalFrame", "FSdfFractalFrame", true ],
	[ "Field/Formula/FormulaJs.ts", "FormulaField", "ISdfFormulaField", true ],
	[ "Field/Formula/FormulaJs.ts", "Value", "FSdfFormulaCodeValue", false ],
	[
		"Field/Formula/FormulaLanguage.ts",
		"FormulaPos",
		"FSdfFormulaPos",
		true,
	],
	[
		"Field/Formula/FormulaLanguage.ts",
		"FormulaType",
		"FSdfFormulaType",
		true,
	],
	[
		"Field/Formula/FormulaLanguage.ts",
		"FormulaExpr",
		"FSdfFormulaExpr",
		true,
	],
	[
		"Field/Formula/FormulaLanguage.ts",
		"FormulaStmt",
		"FSdfFormulaStmt",
		true,
	],
	[
		"Field/Formula/FormulaLanguage.ts",
		"FormulaParam",
		"FSdfFormulaParam",
		true,
	],
	[
		"Field/Formula/FormulaLanguage.ts",
		"FormulaProgram",
		"FSdfFormulaProgram",
		true,
	],
	[ "Field/Formula/FormulaLanguage.ts", "Token", "FSdfFormulaToken", false ],
	[
		"Field/Formula/FormulaLanguage.ts",
		"Symbol",
		"FSdfFormulaSymbol",
		false,
	],
	[
		"Field/Formula/FormulaPresets.ts",
		"FormulaPreset",
		"FSdfFormulaPreset",
		true,
	],
	[ "Field/SdfField.ts", "SdfHit", "FSdfHit", true ],
	[ "Field/Standing.ts", "StandingOptions", "FSdfStandingOptions", true ],
	[ "Field/Standing.ts", "StandingPlace", "FSdfStandingPlace", true ],
	[ "Splats/GrassField.ts", "SdfGrassOptions", "FSdfGrassOptions", true ],
	[ "Splats/GrassField.ts", "GroundSample", "FSdfGroundSample", true ],
	[ "World/SdfWorld.ts", "SdfFoldBase", "ISdfFoldBase", true ],
	[ "World/SdfWorld.ts", "SdfWorldOptions", "FSdfWorldOptions", true ],
] as const;

it.each( Cases )( "classifies %s: %s -> %s", (
	file, legacy, canonical, isPublic,
) => {
	const path = resolve( import.meta.dirname, "../Source", file );
	const source = ts.createSourceFile(
		path, readFileSync( path, "utf8" ), ts.ScriptTarget.Latest, true,
	);
	const declarations = source.statements.filter(
		node => ts.isInterfaceDeclaration( node )
			|| ts.isTypeAliasDeclaration( node ),
	);
	const declaration = declarations.find( c => c.name.text === canonical );
	const alias = declarations.find( c => c.name.text === legacy );

	expect( declaration ).toBeDefined();
	expect( declaration!.modifiers?.some(
		m => m.kind === ts.SyntaxKind.ExportKeyword,
	) ?? false ).toBe( isPublic );
	if ( isPublic ) {
		expect( alias && ts.isTypeAliasDeclaration( alias )
			&& alias.type.getText( source ) ).toBe( canonical );
		expect( alias?.modifiers?.some(
			m => m.kind === ts.SyntaxKind.ExportKeyword,
		) ).toBe( true );
	} else {
		expect( alias ).toBeUndefined();
	}
	expect( Reflect.has( Sdf, canonical ) ).toBe( false );
	expect( Reflect.has( Sdf, legacy ) ).toBe( false );
} );

it( "preserves formula grammar and the serialized base discriminator", () => {
	const descriptor = {
		Kind: "Formula" as const,
		Options: {
			Source: "iterate { } distance { return p.x + 2; }",
			Frame: { Iterations: 0, Thickness: 0, DistanceScale: 1 },
		},
	};
	const program = Sdf.ParseFormula( descriptor.Options.Source );
	const before = JSON.stringify( descriptor );
	const field = Sdf.CreateBaseLayer( descriptor );

	expect( program.Distance?.[0]?.Kind ).toBe( "Return" );
	expect( field.Distance( 3, 0, 0 ) ).toBe( 5 );
	expect( JSON.stringify( descriptor ) ).toBe( before );
} );
