// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

function ReadSource( path: string ): ts.SourceFile {
	const full = resolve( import.meta.dirname, "../../Modules/Engine", path );

	return ts.createSourceFile(
		full, readFileSync( full, "utf8" ), ts.ScriptTarget.Latest, true,
	);
}

it.each( [
	["WorldRuntime/Source/Index.ts", "InstanceState", "FWorldInstanceState"],
	[
		"WorldRuntime/Source/PhysicsPreparation.ts",
		"StaticBody",
		"FWorldStaticBody",
	],
	[
		"WorldRuntime/Source/PhysicsPreparation.ts",
		"CollisionService",
		"IWorldCollisionService",
	],
	[
		"WorldRuntime/Source/PhysicsPreparation.ts",
		"BodyResolver",
		"IWorldBodyResolver",
	],
	["WorldPartition/Source/Index.ts", "Position", "FPartitionPosition"],
	["CompiledMaps/Source/SectorBounds.ts", "Point", "FSectorPoint"],
] )(
	"%s: %s has the canonical internal role name %s",
	( path, old, canonical ) => {
		const source = ReadSource( path );
		const declarations = source.statements.filter(
			node => ts.isInterfaceDeclaration( node )
			|| ts.isTypeAliasDeclaration( node ),
		);
		const type = declarations.find( node => node.name.text === canonical );
		expect( type ).toBeDefined();
		expect( declarations.some( node => node.name.text === old ) )
			.toBe( false );
		expect( type!.modifiers?.some(
			modifier => modifier.kind === ts.SyntaxKind.ExportKeyword,
		) ?? false ).toBe( false );
		if ( canonical === "FWorldInstanceState" ) {
			expect(
				type!.typeParameters?.map( parameter => parameter.name.text ),
			)
				.toEqual( ["TValue"] );
		}
	},
);

it(
	"preserves the authored partition Position property and its tuple type",
	() => {
		const source = ReadSource( "WorldPartition/Source/Index.ts" );
		const contract = source.statements.filter( ts.isInterfaceDeclaration )
			.find( node => node.name.text === "FPartitionSource" );
		expect(
			contract!.members.map( member => member.name?.getText( source ) ),
		)
			.toEqual( ["Position", "Radius", "Priority"] );
		const position = contract!.members[0] as ts.PropertySignature;
		expect( position.type?.getText( source ) )
			.toMatch( /^(Position|FPartitionPosition)$/ );
	},
);
