// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = fileURLToPath( new URL( ".", import.meta.url ) );
const engine = join( here, "..", ".." );
const templates = join( here, "..", "..", "..", "Templates" );

function Walk( directory: string, files: string[] ): void {
	for ( const entry of readdirSync( directory, { withFileTypes: true } ) ) {
		const path = join( directory, entry.name );

		if ( entry.isDirectory() ) {
			if ( entry.name !== "node_modules" && entry.name !== "Tests" ) {
				Walk( path, files );
			}
		}
		else if ( entry.name.endsWith( ".ts" ) || entry.name.endsWith( ".cs" )
			|| entry.name.endsWith( ".json" ) ) {
			files.push( path );
		}
	}
}

function Code( text: string ): string {
	return text
		.replace( /\/\*[\s\S]*?\*\//g, "" )
		.replace( /(^|[^:"'])\/\/.*$/gm, "$1" );
}

function Quotes( text: string ): string[] {
	return [ ...Code( text ).matchAll( /"([^"\\\n]+)"/g ) ]
		.map( ( match ) => match[1] ?? "" );
}

function ActionNames( value: unknown, into: Set<string> ): void {
	if ( Array.isArray( value ) ) {
		for ( const item of value ) {
			ActionNames( item, into );
		}
		return;
	}
	if ( !value || typeof value !== "object" ) {
		return;
	}
	const record = value as { Actions?: unknown; } & Record<string, unknown>;

	if ( Array.isArray( record.Actions ) ) {
		for ( const action of record.Actions ) {
			const name = ( action as { Name?: unknown; } ).Name;

			if ( typeof name === "string" ) {
				into.add( name );
			}
		}
	}
	for ( const child of Object.values( record ) ) {
		ActionNames( child, into );
	}
}

function TemplateActions(): Set<string> {
	const names = new Set<string>();
	const files: string[] = [];

	Walk( templates, files );
	for ( const file of files ) {
		if ( !file.endsWith( ".input.json" ) ) {
			continue;
		}
		ActionNames( JSON.parse( readFileSync( file, "utf8" ) ), names );
	}
	return names;
}

function QuotedActions( names: Set<string> ): Record<string, string[]> {
	const files: string[] = [];
	const found: Record<string, string[]> = {};

	Walk( join( engine, "Core", "Source" ), files );
	Walk( join( engine, "Modules" ), files );
	for ( const file of files ) {
		if ( !file.includes( `${ join( "Modules" ) }` ) && !file.includes( "Core" ) ) {
			continue;
		}
		if ( !file.endsWith( ".ts" ) && !file.endsWith( ".cs" ) ) {
			continue;
		}
		if ( file.includes( `${ join( "Modules" ) }` )
			&& !file.includes( `${ join( "Source" ) }` ) ) {
			continue;
		}
		const hits = [ ...new Set( Quotes( readFileSync( file, "utf8" ) ) ) ]
			.filter( ( quote ) => names.has( quote ) )
			.sort();

		if ( hits.length > 0 ) {
			found[relative( engine, file ).replaceAll( "\\", "/" )] = hits;
		}
	}
	return found;
}

describe( "First Person action names still quoted by the engine", () => {
	it(
		"matches the template names in engine source and quotes no raw "
			+ "preset keys",
		() => {
			const names = TemplateActions();

			expect( names.has( "Jump" ) ).toBe( true );
			expect( names.has( "Fire" ) ).toBe( true );
			expect( QuotedActions( names ) ).toEqual( {
				"Core/Source/Engine/Components/Camera/CameraComponent.ts": [
					"LookDown", "LookLeft", "LookRight", "LookUp", "ToggleView",
				],
				"Core/Source/Engine/Components/Camera/StrategyCamera.ts": [
					"LookDown", "LookLeft", "LookRight", "LookUp", "PanView",
					"Recenter", "RotateLeft", "RotateRight", "ZoomIn",
					"ZoomOut",
				],
				"Core/Source/Engine/Components/Mover/MoverComponent.ts": [
					"Jump", "Noclip", "PresetDoom3", "PresetHybrid",
					"PresetQuake", "PresetQuakeStrafe", "PresetRealistic",
				],
				"Core/Source/Engine/Gameplay/Recipes.ts": ["Sprint"],
				"Core/Source/Engine/Gameplay/Scripts.ts": ["Fire", "Jump"],
				"Core/Source/Engine/Services/InputService.ts": [
					"MoveBack", "MoveForward", "MoveLeft", "MoveRight",
				],
				"Core/Source/Examples/ComponentExamples.ts": ["Fire"],
			} );

			const files: string[] = [];
			const digits: Record<string, string[]> = {};

			Walk( join( engine, "Core", "Source" ), files );
			Walk( join( engine, "Modules" ), files );
			for ( const file of files ) {
				if ( !file.endsWith( ".ts" ) && !file.endsWith( ".cs" ) ) {
					continue;
				}
				const hits = [
					...new Set( Quotes( readFileSync( file, "utf8" ) ) ),
				]
					.filter( ( quote ) => /^Digit[1-5]$/u.test( quote ) )
					.sort();

				if ( hits.length > 0 ) {
					digits[relative( engine, file )
						.replaceAll( "\\", "/" )] = hits;
				}
			}
			expect( digits ).toEqual( {} );
			expect( Quotes( readFileSync(
				join( engine, "Core/Source/Engine/Input/InputActions.ts" ),
				"utf8",
			) ).filter( ( quote ) => names.has( quote ) ) ).toEqual( [] );
		},
	);
} );
