// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const Root = resolve( import.meta.dirname, "../Source" );

function SourceFiles( directory: string ): string[] {
	return readdirSync( directory, { withFileTypes: true } ).flatMap( entry => {
		const path = join( directory, entry.name );

		if ( entry.isDirectory() ) {
			return entry.name === "Csr" ? [] : SourceFiles( path );
		}
		return entry.name.endsWith( ".ts" ) ? [ path ] : [];
	} );
}

const Cases = SourceFiles( Root ).map( file => [
	relative( Root, file ).replaceAll( "\\", "/" ), file,
] as const );

it.each( Cases )( "follows non-renderer SDF naming in %s", ( file, path ) => {
	const source = ts.createSourceFile(
		path, readFileSync( path, "utf8" ), ts.ScriptTarget.Latest, true,
	);
	const failures: string[] = [];

	function Visit( node: ts.Node ): void {
		if ( ( ts.isClassDeclaration( node )
			|| ts.isInterfaceDeclaration( node )
			|| ts.isTypeAliasDeclaration( node )
			|| ts.isEnumDeclaration( node ) ) && node.name ) {
			const name = node.name.text;
			const alias = ts.isTypeAliasDeclaration( node )
				&& ts.isTypeReferenceNode( node.type )
				&& /^(?:CS|C|F|I|E|T)[A-Z]/u.test(
					node.type.typeName.getText( source ),
				)
				&& ts.getJSDocTags( node ).some(
					tag => tag.tagName.text === "deprecated",
				);
			const error = file === "Field/Formula/FormulaLanguage.ts"
				&& name === "FormulaError";

			if ( !alias && !error && !/^(?:CS|C|F|I|E|T)[A-Z]/u.test( name ) ) {
				failures.push( "type: " + name );
			}
		}
		if ( ts.isMethodDeclaration( node ) || ts.isMethodSignature( node ) ) {
			const name = node.name.getText( source );
			const mods = ts.getModifiers( node ) ?? [];
			const isPrivate = mods.some(
				m => m.kind === ts.SyntaxKind.PrivateKeyword,
			) || ts.isPrivateIdentifier( node.name );
			const isProtected = mods.some(
				m => m.kind === ts.SyntaxKind.ProtectedKeyword,
			);
			const worker = ts.isMethodSignature( node )
				&& ( file === "Workers/MeshWorker.ts"
					|| file === "Workers/SdfMeshWorkers.ts" )
				&& [ "postMessage", "terminate" ].includes( name );

			if ( !worker && ( !/^#?[A-Z]/u.test( name )
				|| ( isPrivate && !name.endsWith( "Internal" ) )
				|| ( isProtected && !name.endsWith( "Protected" ) ) ) ) {
				failures.push( "method: " + name );
			}
		}
		if ( ts.isFunctionDeclaration( node ) && node.name
			&& !/^[A-Z]/u.test( node.name.text ) ) {
			failures.push( "function: " + node.name.text );
		}
		if ( ts.isTypeParameterDeclaration( node )
			&& !/^T[A-Z]/u.test( node.name.text ) ) {
			failures.push( "generic parameter: " + node.name.text );
		}
		ts.forEachChild( node, Visit );
	}

	Visit( source );
	expect( failures ).toEqual( [] );
} );
