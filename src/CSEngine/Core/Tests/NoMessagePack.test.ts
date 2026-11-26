// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// MessagePack is for files only (decided 2026-10-24): while a game runs,
// TypeScript, C# and the workers talk through typed arrays (SlotCodec). This
// keeps it so: no runtime source encodes or decodes MessagePack, except what
// stores data (the settings).

const Src = join( import.meta.dirname, "..", "..", ".." );

/**
 * Every file under `directory` with one of the extensions (no node_modules,
 * builds).
 */
function Files( directory: string, extensions: string[] ): string[] {
	const found: string[] = [];

	for ( const name of readdirSync( directory ) ) {
		const path = join( directory, name );

		if ( [ "node_modules", "obj", "bin", "Binaries", "dist" ].includes(
			name,
		) ) {
			continue;
		}
		if ( statSync( path ).isDirectory() ) {
			found.push( ...Files( path, extensions ) );
		}
		else if ( extensions.some(
			( extension ) => name.endsWith( extension ),
		) ) {
			found.push( path );
		}
	}
	return found;
}

const Allowed = new Set( [
	// the codec itself
	"Modules/Common/DataStream/Source/MessagePack.ts",
	"Modules/Common/DataStream/Source/Index.ts",
	"Modules/Common/DataStream/DotNet/MessagePack.cs",
	"Modules/Common/DataStream/DotNet/MessageMapper.cs",
	// stored data: a release build keeps it binary
	"Core/Source/Engine/Storage/SettingsStorage.ts",
	// the profiler's files: a release build writes them binary
	"Core/Source/Engine/Diagnostics/CseTrace.ts",
	// authored ECS maps are compiled to and read from .csemapbin files
	"Core/Source/Engine/Scenes/CompiledMapDocument.ts",
	// prepared map geometry read from .cselevelbin files
	"Modules/Engine/CompiledMaps/Source/Index.ts",
	// persisted world state files use the same file codec
	"Modules/Engine/WorldPersistence/Source/Index.ts",
	// compiler writes prepared map geometry to .cselevelbin files
	"Modules/Editor/MapCompiler/Source/CompileMap.ts",
] );

// an import of the codec from @cse/datastream
const TypeScriptUse = new RegExp(
	String.raw`import\s*\{[^}]*\b(?:Encode|Decode|MessagePackReader|`
		+ String.raw`MessagePackWriter)\b[^}]*\}\s*from\s*"(?:@cse/datastream|[^"]*/DataStream/Source/MessagePack\.ts)"`,
);

// the codec made or called, or MessageMapper's byte form
const CSharpUse = new RegExp(
	String.raw`new MessagePack(?:Writer|Reader)|MessagePack\.(?:Encode|Decode)`
		+ String.raw`|MessageMapper\.(?:Write|Read)\s*[<(]`,
);

describe( "MessagePack only for files", () => {
	it( "no runtime source of TypeScript or C# encodes or decodes it", () => {
		const roots = [
			"CSEngine/Core/Source",
			"CSEngine/Modules",
			"Templates",
			"Perf",
		];
		const users = roots.flatMap( ( root ) => Files(
			join( Src, root ),
			[ ".ts", ".vue", ".cs" ],
		) )
			// tests may make MessagePack to check the codec
			.filter(
				( path ) => !/[\\/](?:Tests|[\w.]+\.Tests)[\\/]/.test( path ),
			)
			.map( ( path ) => [
				relative( join( Src, "CSEngine" ), path )
					.replaceAll( "\\", "/" ),
				readFileSync( path, "utf8" ),
			] as const )
			.filter( ( [name, text] ) => ( name.endsWith( ".cs" )
				? CSharpUse
				: TypeScriptUse ).test( text ) )
			.map( ( [name] ) => name );

		// (the search finds what it should: the settings storage uses it)
		expect( users )
			.toContain( "Core/Source/Engine/Storage/SettingsStorage.ts" );
		expect( users.filter( ( name ) => !Allowed.has( name ) ) )
			.toEqual( [] );
	} );
} );
