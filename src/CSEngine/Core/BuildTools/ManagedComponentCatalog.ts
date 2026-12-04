// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import {
	basename, isAbsolute, relative, resolve, sep,
} from "node:path";
import type {
	FManagedComponentCatalog,
	FManagedComponentCatalogSnapshot,
	FManagedComponentDeclaration,
	FManagedComponentMember,
	FManagedComponentSourceLocation,
} from "../Source/Engine/Projects/ProjectScriptCatalogStatus.ts";
import {
	CopyManagedCollectionDefault, CopyManagedSliderBounds, CopyManagedVectorDefault,
	IsManagedCollectionShape, IsManagedDisplayHint, IsManagedEnumNames, IsManagedObjectMembers,
} from "../Source/Engine/Projects/ProjectScriptCatalogStatus.ts";

export type FManagedComponentConfiguration = "Debug" | "Release";

const ManifestLimit = 16 * 1024 * 1024;
const AssemblyLimit = 256 * 1024 * 1024;
const ComponentLimit = 10000;
const MemberLimit = 4096;
const SourceLocationLimit = 2048;
const GuidPattern =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HashPattern = /^[0-9a-f]{64}$/i;

type FJsonRecord = Record<string, unknown>;

function IsRecord( value: unknown ): value is FJsonRecord {
	return typeof value === "object"
		&& value !== null
		&& !Array.isArray( value );
}

function RequiredString( value: unknown, label: string ): string {
	if ( typeof value !== "string" || value.length === 0
		|| value !== value.trim() || /[\u0000-\u001f\u007f]/.test( value ) ) {
		throw new Error( "managed component manifest has an invalid " + label );
	}
	return value;
}

function IsInside( file: string, root: string ): boolean {
	const path = relative( root, file );

	return path === "" || ( !isAbsolute( path ) && path !== ".."
		&& !path.startsWith( ".." + sep ) );
}

function RealDirectory(
	path: string,
	projectRoot: string,
	label: string,
): string {
	const real = realpathSync( path );

	if ( !IsInside( real, projectRoot ) || !statSync( real ).isDirectory() ) {
		throw new Error(
			"managed component " + label + " path escapes the project",
		);
	}
	return real;
}

function RealFile( path: string, root: string, label: string ): string {
	const real = realpathSync( path );

	if ( !IsInside( real, root ) || !statSync( real ).isFile() ) {
		throw new Error(
			"managed component "
				+ label
				+ " path escapes its allowed directory",
		);
	}
	return real;
}

function RelativeManifestPath(
	value: unknown,
	prefix: string,
	label: string,
): string {
	const path = RequiredString( value, label );

	if ( path.includes( "\\" ) || path.startsWith( "/" ) || isAbsolute( path )
		|| !path.startsWith( prefix )
		|| path.split( "/" )
			.some(
				part => part === "" || part === "." || part === ".."
			|| part.includes( ":" ) || /[\u0000-\u001f\u007f]/.test( part ),
			) ) {
		throw new Error( "managed component " + label + " path is invalid" );
	}
	return path;
}

/** The host-side manifest location written by CSEngine.Game.targets. */
export function ManagedComponentManifestPath(
	directory: string,
	csproj: string,
	configuration: FManagedComponentConfiguration,
): string {
	const projectFile = basename( csproj );

	if ( !projectFile.toLowerCase().endsWith( ".csproj" ) ) {
		throw new Error( "managed component project file is invalid" );
	}
	return resolve(
		directory, "Saved/Cache/Managed", projectFile, "Catalog",
		configuration + ".json",
	);
}

function ReadMembers( value: unknown ): readonly FManagedComponentMember[] {
	if ( !Array.isArray( value ) || value.length > MemberLimit ) {
		throw new Error( "managed component member metadata is invalid" );
	}
	return value.map( member => {
		if ( !IsRecord( member ) ) {
			throw new Error( "managed component member metadata is invalid" );
		}
		const name = RequiredString( member.Name, "member name" );
		const declaringType = RequiredString(
			member.DeclaringType,
			"member declaring type",
		);
		const type = RequiredString( member.Type, "member type" );

		if ( member.Kind !== "field" && member.Kind !== "property" ) {
			throw new Error( "managed component member kind is invalid" );
		}
		if ( typeof member.Writable !== "boolean" ) {
			throw new Error(
				"managed component member write policy is invalid",
			);
		}
		const exposed = member.Exposed === undefined ? false : member.Exposed;

		if ( typeof exposed !== "boolean" ) {
			throw new Error(
				"managed component member exposure policy is invalid",
			);
		}
		const displayName = member.DisplayName === null
			|| member.DisplayName === undefined
			? null
			: RequiredString( member.DisplayName, "member display name" );

		if ( displayName !== null && !exposed ) {
			throw new Error(
				"managed component member display name requires exposure",
			);
		}
		const objectMembers = member.ObjectMembers;
		if ( objectMembers !== undefined && ( !exposed || !IsManagedObjectMembers( objectMembers ) ) ) {
			throw new Error( "managed component object members are invalid" );
		}
		const enumNames = member.EnumNames;

		if ( enumNames !== undefined
			&& ( !exposed || !IsManagedEnumNames( enumNames ) ) ) {
			throw new Error( "managed component member enum names are invalid" );
		}
		const enumDefault = member.EnumDefault;

		if ( enumDefault !== undefined && ( member.Kind !== "field"
			|| typeof enumDefault !== "string"
			|| !enumNames?.includes( enumDefault ) ) ) {
			throw new Error( "managed component member enum default is invalid" );
		}
		const collection = member.Collection;

		if ( collection !== undefined && ( !exposed || enumNames !== undefined
			|| !IsManagedCollectionShape( collection, type ) ) ) {
			throw new Error( "managed component member collection is invalid" );
		}
		const collectionDefault = collection && member.Kind === "field"
			? CopyManagedCollectionDefault( member.CollectionDefault, collection )
			: undefined;

		if ( member.CollectionDefault !== undefined && collectionDefault === undefined ) {
			throw new Error( "managed component member collection default is invalid" );
		}
		const vectorDefault = exposed && member.Kind === "field" && enumNames === undefined && collection === undefined
			? CopyManagedVectorDefault( member.VectorDefault, type ) : undefined;

		if ( member.VectorDefault !== undefined && vectorDefault === undefined ) {
			throw new Error( "managed component member vector default is invalid" );
		}
		const slider = exposed && enumNames === undefined && collection === undefined
			? CopyManagedSliderBounds( member.Slider, type ) : undefined;

		if ( member.Slider !== undefined && slider === undefined ) {
			throw new Error( "managed component member slider is invalid" );
		}
		return {
			Name: name,
			DeclaringType: declaringType,
			Type: type,
			Kind: member.Kind,
			Writable: member.Writable,
			Exposed: exposed,
			DisplayName: displayName,
			...( objectMembers === undefined ? {} : { ObjectMembers: objectMembers } ),
			...( enumNames === undefined ? {} : { EnumNames: enumNames } ),
			...( enumDefault === undefined ? {} : { EnumDefault: enumDefault } ),
			...( collectionDefault === undefined ? {} : { CollectionDefault: collectionDefault } ),
			...( vectorDefault === undefined ? {} : { VectorDefault: vectorDefault } ),
			...( slider === undefined ? {} : { Slider: slider } ),
			...( exposed && IsManagedDisplayHint( member.DisplayHint ) ? { DisplayHint: member.DisplayHint } : {} ),
			...( collection === undefined ? {} : { Collection: {
				Kind: collection.Kind, ElementType: collection.ElementType,
			} } ),
		};
	} );
}

function ReadSourceLocations(
	value: unknown,
	projectRoot: string,
	projectRootReal: string,
): readonly FManagedComponentSourceLocation[] {
	if ( !Array.isArray( value ) || value.length > SourceLocationLimit ) {
		throw new Error( "managed component source locations are invalid" );
	}
	const sourceRoot = resolve( projectRoot, "Source" );
	let sourceRootReal: string;

	try {
		sourceRootReal = RealDirectory( sourceRoot, projectRootReal, "Source" );
	}
	catch {
		// Navigation is optional; an unsafe or absent Source root yields no
		// hints.
		return [];
	}
	const result: FManagedComponentSourceLocation[] = [];
	const seen = new Set<string>();

	for ( const location of value ) {
		if ( !IsRecord( location ) ) {
			throw new Error( "managed component source location is invalid" );
		}
		const file = location.File;
		const line = location.Line;
		const column = location.Column;

		if ( !Number.isSafeInteger( line ) || ( line as number ) <= 0
			|| !Number.isSafeInteger( column ) || ( column as number ) <= 0 ) {
			throw new Error(
				"managed component source coordinates are invalid",
			);
		}
		if ( typeof file !== "string" || !file.startsWith( "Source/" )
			|| file.includes( "\\" ) || file.startsWith( "/" )
			|| isAbsolute( file )
			|| file.split( "/" )
				.some(
					part => part === "" || part === "." || part === ".."
				|| part.includes( ":" ) || /[\u0000-\u001f\u007f]/.test( part ),
				) ) {
			continue;
		}
		// The validated segments start with Source and cannot reset the root or
		// traverse parents. Still check the resolved filesystem target below.
		const lexical = resolve( projectRoot, ...file.split( "/" ) );

		try {
			const real = realpathSync( lexical );

			if ( !IsInside( real, sourceRootReal ) || !statSync( real )
				.isFile() ) {
				continue;
			}
		}
		catch {
			continue;
		}
		const key = file + "\u0000" + line + "\u0000" + column;

		if ( seen.has( key ) ) {
			continue;
		}
		seen.add( key );
		result.push(
			{ File: file, Line: line as number, Column: column as number },
		);
	}
	return result;
}

function ReadComponents(
	value: unknown,
	projectRoot: string,
	projectRootReal: string,
): readonly FManagedComponentDeclaration[] {
	if ( !Array.isArray( value ) || value.length > ComponentLimit ) {
		throw new Error( "managed component declarations are invalid" );
	}
	const names = new Set<string>();
	const keys = new Map<string, string>();
	const components: FManagedComponentDeclaration[] = [];

	for ( const declaration of value ) {
		if ( !IsRecord( declaration ) ) {
			throw new Error( "managed component declaration is invalid" );
		}
		const name = RequiredString( declaration.Name, "component name" );
		const fullName = RequiredString(
			declaration.FullName,
			"component full name",
		);

		if ( names.has( fullName ) ) {
			throw new Error(
				"duplicate managed component key \"" + fullName + "\"",
			);
		}
		names.add( fullName );
		let displayName: string | null = null;

		if ( declaration.DisplayName !== null
			&& declaration.DisplayName !== undefined ) {
			if ( typeof declaration.DisplayName !== "string"
				|| /[\u0000-\u001f\u007f]/.test( declaration.DisplayName ) ) {
				throw new Error( "managed component display name is invalid" );
			}
			displayName = declaration.DisplayName;
		}
		if ( !Array.isArray( declaration.ScriptAliases )
			|| declaration.ScriptAliases.length > 128 ) {
			throw new Error( "managed component aliases are invalid" );
		}
		const aliases: string[] = [];
		const localKeys = new Set<string>( [fullName] );

		for ( const value of declaration.ScriptAliases ) {
			const alias = RequiredString( value, "component alias" );

			if ( alias.includes( "," ) || localKeys.has( alias ) ) {
				if ( alias === fullName ) {
					continue;
				}
				throw new Error(
					"duplicate managed component key \"" + alias + "\"",
				);
			}
			localKeys.add( alias );
			aliases.push( alias );
		}
		for ( const key of localKeys ) {
			const owner = keys.get( key );

			if ( owner !== undefined && owner !== fullName ) {
				throw new Error(
					"duplicate managed component key \"" + key + "\"",
				);
			}
			keys.set( key, fullName );
		}
		const members = ReadMembers( declaration.Members );
		const sourceLocations = ReadSourceLocations(
			declaration.SourceLocations, projectRoot, projectRootReal,
		);
		components.push( {
			Name: name,
			FullName: fullName,
			DisplayName: displayName,
			ScriptAliases: aliases,
			Members: members,
			SourceLocations: sourceLocations,
		} );
	}
	return components;
}

/**
 * Reads only the current, successfully published managed assembly manifest. The
 * assembly hash ties metadata to the exact compiler TargetPath bytes; source
 * paths are retained only when their real paths stay inside the project's
 * Source.
 */
export function ReadManagedComponentManifest(
	directory: string,
	csproj: string,
	configuration: FManagedComponentConfiguration,
): FManagedComponentCatalog {
	const projectRoot = resolve( directory );
	const projectRootReal = realpathSync( projectRoot );

	if ( !statSync( projectRootReal ).isDirectory() ) {
		throw new Error( "managed component project root is invalid" );
	}
	const managedRoot = RealDirectory(
		resolve( projectRoot, "Saved/Cache/Managed" ),
		projectRootReal,
		"manifest",
	);
	const manifestPath = ManagedComponentManifestPath(
		projectRoot, csproj, configuration,
	);
	const manifestReal = RealFile( manifestPath, managedRoot, "manifest" );
	const manifestStat = statSync( manifestReal );

	if ( manifestStat.size > ManifestLimit ) {
		throw new Error( "managed component manifest is too large" );
	}
	const document: unknown = JSON.parse(
		readFileSync( manifestReal, "utf8" ),
	);

	if ( !IsRecord( document ) ) {
		throw new Error( "managed component manifest is invalid" );
	}
	const assemblyName = RequiredString(
		document.AssemblyName,
		"assembly name",
	);

	if ( assemblyName.includes( "/" ) || assemblyName.includes( "\\" )
		|| assemblyName.includes( ":" ) ) {
		throw new Error( "managed component assembly name is invalid" );
	}
	const moduleVersionId = RequiredString(
		document.ModuleVersionId,
		"module version id",
	);

	if ( !GuidPattern.test( moduleVersionId ) ) {
		throw new Error( "managed component module version id is invalid" );
	}
	const hash = RequiredString( document.AssemblySha256, "assembly hash" );

	if ( !HashPattern.test( hash ) ) {
		throw new Error( "managed component assembly hash is invalid" );
	}
	// The SDK publishes metadata from TargetPath, not the trimmed web bundle.
	const outputPrefix = "Binaries/Scripts/" + configuration
		+ "/net10.0/browser-wasm/";
	const outputRoot = resolve( projectRoot, outputPrefix );
	const assemblyFile = RelativeManifestPath(
		document.AssemblyFile, outputPrefix, "assembly",
	);

	if ( assemblyFile.slice( outputPrefix.length ).toLowerCase()
		!== ( assemblyName + ".dll" ).toLowerCase() ) {
		throw new Error(
			"managed component assembly path does not match its identity",
		);
	}
	const outputRootReal = RealDirectory(
		outputRoot, projectRootReal, "assembly",
	);

	// Do not accept a junction into another configuration or output directory.
	if ( relative( resolve( projectRootReal, outputPrefix ), outputRootReal )
		!== "" ) {
		throw new Error( "managed component assembly path escapes its output" );
	}
	const assemblyPath = resolve( projectRoot, ...assemblyFile.split( "/" ) );
	const assemblyReal = RealFile( assemblyPath, outputRootReal, "assembly" );
	const assemblyStat = statSync( assemblyReal );

	if ( assemblyStat.size > AssemblyLimit ) {
		throw new Error( "managed component assembly is too large" );
	}
	const actualHash = createHash( "sha256" )
		.update( readFileSync( assemblyReal ) )
		.digest( "hex" );

	if ( actualHash !== hash.toLowerCase() ) {
		throw new Error(
			"managed component assembly hash does not match the manifest",
		);
	}
	return {
		AssemblyName: assemblyName,
		ModuleVersionId: moduleVersionId.toLowerCase(),
		Components: ReadComponents(
			document.Components,
			projectRoot,
			projectRootReal,
		),
	};
}

function AbsentSnapshot(): FManagedComponentCatalogSnapshot {
	return {
		state: "absent", revision: 0, completed: 0, successful: 0,
		error: null, catalog: null,
	};
}

/**
 * Project/server-scoped last-good managed metadata, independent of JS modules.
 */
export class CSManagedComponentCatalogRevision {
	private _snapshot = AbsentSnapshot();

	private _closed = false;

	public get Snapshot(): FManagedComponentCatalogSnapshot {
		return this._snapshot;
	}

	public Begin( revision: number ): void {
		if ( this._closed ) {
			return;
		}
		if ( !Number.isSafeInteger( revision )
			|| revision <= this._snapshot.revision ) {
			throw new Error(
				"managed component catalog revisions must increase",
			);
		}
		this._snapshot = {
			...this._snapshot,
			state: "building",
			revision,
			error: null,
		};
	}

	public Succeed(
		revision: number,
		catalog: FManagedComponentCatalog,
	): void {
		if ( this._closed || this._snapshot.state !== "building"
			|| this._snapshot.revision !== revision ) {
			return;
		}
		this._snapshot = {
			state: "ready",
			revision,
			completed: revision,
			successful: revision,
			error: null,
			catalog,
		};
	}

	public Fail( revision: number, error: unknown ): void {
		if ( this._closed || this._snapshot.state !== "building"
			|| this._snapshot.revision !== revision ) {
			return;
		}
		const detail = error instanceof Error ? error.message : String( error );
		this._snapshot = {
			...this._snapshot,
			state: "failed",
			completed: revision,
			error: detail.slice( 0, 4096 ),
		};
	}

	public SetAbsent(): void {
		if ( !this._closed ) {
			this._snapshot = AbsentSnapshot();
		}
	}

	public Close(): void {
		this._closed = true;
	}
}
