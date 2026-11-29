// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";
import * as Sdf from "../Source/Index";

const Cases = [
	[ "Field/BaseLayers.ts", "SdfBaseLayer", "ISdfBaseLayer" ],
	[ "Field/Standing.ts", "SdfDistanceSource", "ISdfDistanceSource" ],
	[ "Mesh/MeshChunks.ts", "SdfChunkSource", "ISdfChunkSource" ],
	[ "Edits/EditList.ts", "EditWatcher", "ISdfEditWatcher" ],
	[ "Workers/SdfMeshWorkers.ts", "MeshWorkerPort", "ISdfMeshWorkerPort" ],
] as const;

it.each( Cases )(
	"declares the canonical contract in %s: %s -> %s",
	( file, legacy, canonical ) => {
		const path = resolve( import.meta.dirname, "../Source", file );
		const source = ts.createSourceFile(
			path, readFileSync( path, "utf8" ), ts.ScriptTarget.Latest, true,
		);
		const interfaces = source.statements.filter(
			ts.isInterfaceDeclaration,
		);
		const declaration = interfaces.find( c => c.name.text === canonical );
		const alias = source.statements.filter( ts.isTypeAliasDeclaration )
			.find( c => c.name.text === legacy );

		expect( declaration ).toBeDefined();
		expect( declaration!.modifiers?.some(
			m => m.kind === ts.SyntaxKind.ExportKeyword,
		) ).toBe( true );
		expect( interfaces.map( c => c.name.text ) ).not.toContain( legacy );
		expect( alias?.type.getText( source ) ).toBe( canonical );
		expect( alias?.modifiers?.some(
			m => m.kind === ts.SyntaxKind.ExportKeyword,
		) ).toBe( true );
		expect( Reflect.has( Sdf, canonical ) ).toBe( false );
		expect( Reflect.has( Sdf, legacy ) ).toBe( false );
	},
);
