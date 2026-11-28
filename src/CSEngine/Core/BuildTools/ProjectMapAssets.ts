import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { FMapAsset } from "../Source/Engine/Scenes/CSMapLoader.ts";
import { ValidateMapDocument } from "../Source/Engine/Scenes/MapDocument.ts";
import {
	MapSettingsPath,
	ParseMapSettings,
} from "../Source/Engine/Projects/MapSettings.ts";
import type { FResolvedProject } from "./ProjectResolution.ts";

export interface FProjectMapAsset {
	readonly file: string;
	readonly projectDirectory: string;
	readonly asset: FMapAsset;
}

export function ReadProjectMaps(
	directory: string, bCompiled: boolean, moduleRoots: readonly string[] = [],
): FProjectMapAsset[] {
	const files = new Map( [directory, ...moduleRoots].flatMap(
		( root ) => MapFilesIn( root ).map( ( file ) => [file, root] as const ),
	) );
	const maps: FProjectMapAsset[] = [];
	const ids = new Set<string>();

	for ( const [file, projectDirectory] of files ) {
		try {
			const source = JSON.parse(
				readFileSync( file, "utf8" ),
			) as unknown;

			if ( IsGeometryMap( source ) ) {
				continue;
			}
			const { id, name, description } = ValidateMapDocument( source );

			if ( ids.has( id ) ) {
				throw new Error( `Duplicate map ID "${ id }"` );
			}
			ids.add( id );
			const stem = createHash( "sha256" ).update( id )
				.digest( "hex" );
			const url = `maps/${ stem }.csemap${ bCompiled ? "bin" : "" }`;

			maps.push(
				{
					file,
					projectDirectory,
					asset: { id, name, description, url },
				},
			);
		} catch ( error ) {
			throw new Error(
				`Invalid project map "${ file }": ${ String( error ) }`,
			);
		}
	}
	return maps;
}

function MapFilesIn( directory: string ): string[] {
	const content = join( directory, "Content" );

	return existsSync( content )
		? readdirSync( content, { withFileTypes: true, recursive: true } )
			.filter(
				( file ) => file.isFile() && /\.csemap$/i.test( file.name ),
			)
			.map( ( file ) => join( file.parentPath, file.name ) )
			.sort()
		: [];
}

/** An external game module can supply maps next to its Source directory. */
export function ReadResolvedProjectMaps(
	{ Directory, Project }: FResolvedProject, bCompiled: boolean,
): FProjectMapAsset[] {
	const roots = Project.Modules
		.map( ( { Entry } ) => resolve( Directory, dirname( Entry ), ".." ) )
		.filter( ( directory ) => {
			const path = relative( Directory, directory );

			return path === ".."
				|| /^\.\.[\\/]/.test( path )
				|| isAbsolute( path );
		} );

	const maps = ReadProjectMaps( Directory, bCompiled, roots );
	const settingsFile = join( Directory, MapSettingsPath );

	if ( !existsSync( settingsFile ) ) {
		return maps;
	}

	const settings = ParseMapSettings( readFileSync( settingsFile, "utf8" ) );

	if ( settings.LoadFirst === "" ) {
		return maps;
	}

	const index = maps.findIndex(
		( map ) => map.asset.id === settings.LoadFirst,
	);

	if ( index < 0 ) {
		throw new Error(
			`Startup map "${ settings.LoadFirst }" was not found.`,
		);
	}
	return [
		maps[index]!,
		...maps.slice( 0, index ),
		...maps.slice( index + 1 ),
	];
}

function IsGeometryMap( value: unknown ): boolean {
	return typeof value === "object" && value !== null && "levelId" in value
		&& "faces" in value && !( "entities" in value );
}
