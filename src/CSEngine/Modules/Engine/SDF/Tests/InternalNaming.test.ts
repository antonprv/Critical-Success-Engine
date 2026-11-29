// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const Cases = [
	[ "Field/Formula/FormulaGlsl.ts", "GlslEmitter", "CSSdfGlslEmitter" ],
	[ "Field/Formula/FormulaJs.ts", "JsEmitter", "CSSdfJsEmitter" ],
	[ "Field/Formula/FormulaLanguage.ts", "Parser", "CSSdfFormulaParser" ],
	[ "Field/Formula/FormulaLanguage.ts", "Checker", "CSSdfFormulaChecker" ],
	[ "Mesh/SurfaceNets.ts", "ChunkGrid", "CSSdfChunkGrid" ],
	[ "Mesh/SurfaceNets.ts", "MeshBuilder", "CSSdfMeshBuilder" ],
] as const;

it.each( Cases )(
	"uses internal canonical %s: %s -> %s",
	( file, legacy, canonical ) => {
		const path = resolve( import.meta.dirname, "../Source", file );
		const source = ts.createSourceFile(
			path, readFileSync( path, "utf8" ), ts.ScriptTarget.Latest, true,
		);
		const classes = source.statements.filter( ts.isClassDeclaration );
		const declaration = classes.find( ( c ) => c.name?.text === canonical );

		expect( classes.map( ( c ) => c.name?.text ) ).not.toContain( legacy );
		expect( declaration ).toBeDefined();
		expect( declaration!.modifiers?.some(
			( m ) => m.kind === ts.SyntaxKind.ExportKeyword
				|| m.kind === ts.SyntaxKind.DefaultKeyword,
		) ?? false ).toBe( false );
		const constructions: string[] = [];
		const exported: string[] = [];

		function Visit( node: ts.Node ): void {
			if ( ts.isNewExpression( node )
				&& ts.isIdentifier( node.expression ) ) {
				constructions.push( node.expression.text );
			}
			if ( ts.isExportSpecifier( node ) ) {
				exported.push( node.name.text, node.propertyName?.text ?? "" );
			}
			if ( ts.isExportAssignment( node )
				&& ts.isIdentifier( node.expression ) ) {
				exported.push( node.expression.text );
			}
			ts.forEachChild( node, Visit );
		}

		Visit( source );
		expect( constructions ).toContain( canonical );
		expect( constructions ).not.toContain( legacy );
		expect( exported ).not.toContain( canonical );
		expect( exported ).not.toContain( legacy );
	},
);
