// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	EModuleLoadingPhase,
	LoadingPhases,
	EModuleThread,
	EModuleType,
} from "../Modules/ModuleManager.ts";
import type { FPluginReference } from "../Modules/Plugins.ts";

/**
 * A project's descriptor: <Name>.cseproject at the project's root, as Unreal's
 * .uproject. The engine builds the project it describes; the tools (project
 * browser, UI designer) find projects through it.
 */

export const ProjectFileVersion = 1;

/** What kind of game a project starts as: each genre has a template. */
export const enum EProjectGenre {
	Blank = "Blank",
	FirstPerson = "FirstPerson",
	ThirdPerson = "ThirdPerson",
	TopDown = "TopDown",
	Collectathon = "Collectathon",
	/** Not a game: a program made from the Program template (S6-14). */
	Application = "Application",
}

/**
 * A game (the engine runs it) or a program (S6-14): an application with no
 * engine, only UI documents and its Program.ts, built for the desktop only.
 */
export const enum EProjectKind {
	Game = "Game",
	Program = "Program",
}

/** @deprecated Use EProjectGenre. */
export { EProjectGenre as Genre };

/** @deprecated Use EProjectKind. */
export { EProjectKind as ProjectKind };

export const Genres: readonly EProjectGenre[] = [
	EProjectGenre.Blank,
	EProjectGenre.FirstPerson,
	EProjectGenre.ThirdPerson,
	EProjectGenre.TopDown,
	EProjectGenre.Collectathon,
	EProjectGenre.Application,
];

/**
 * A module of the project: like a module descriptor, with the source file that
 * default-exports its class.
 */
export interface FProjectModule {
	Name: string;
	Type: EModuleType;
	LoadingPhase: EModuleLoadingPhase;
	Primary: boolean;
	/**
	 * What it depends on, for a project from before rules files: a module's
	 * <Name>.Build.ts next to its Entry says it now (ModuleRules.ts), and
	 * wins.
	 */
	Dependencies: string[];
	/** The thread it runs in. */
	Thread: EModuleThread;
	/** Path from the project root, e.g. "Source/StarfallModule.ts". */
	Entry: string;
	/**
	 * Its rules file, when not <Name>.Build.ts next to its Entry (a module
	 * whose code is another one's, as the Games Sample's are the templates').
	 */
	Rules?: string;
}

export interface FCseProject {
	FileVersion: number;
	Name: string;
	Description: string;
	/** The template it was created from ("" when made by hand). */
	Template: string;
	/** A program, not a game (absent: a game). */
	Kind?: EProjectKind;
	Genre: EProjectGenre;
	Modules: FProjectModule[];
	Plugins: FPluginReference[];
	/**
	 * Where the project's UI documents are listed, and the theme the game
	 * draws them in (none: the engine's, Windows XP).
	 */
	Ui: { Manifest: string; Theme?: FProjectTheme; };
	/**
	 * The project's input manifests (its actions and bindings), by Id, and the
	 * one in use at start.
	 */
	Input: { Manifests: { Id: string; Path: string; }[]; Default: string; };
	/**
	 * The project's data assets (.csedata), by Id: they sit next to the game,
	 * editable without a rebuild.
	 */
	Data: { Id: string; Path: string; }[];
}

/**
 * A UI theme: the toolkit's kit ("classic": a Windows theme, "tailwind": a
 * Tailwind palette), the Windows theme's id, and the palette.
 */
export interface FProjectTheme {
	Kit: string;
	Theme: string;
	Tailwind?: {
		Accent: string;
		Neutral: string;
		Dark: boolean;
		Radius: string;
	};
}

class CSProjectError extends Error {
	public constructor( reason: string, kind = "project" ) {
		super( `Not a ${ kind } file: ${ reason }` );
	}
}

/**
 * A .cseplugin: a named, versioned bundle of modules (each with its Entry, from
 * the plugin's folder), as Unreal's .uplugin.
 */
export interface FCsePlugin {
	FileVersion: number;
	Name: string;
	FriendlyName: string;
	Version: string;
	Description: string;
	Category: string;
	EnabledByDefault: boolean;
	Modules: FProjectModule[];
	Plugins: FPluginReference[];
}

const IsObject = ( value: unknown ): value is Record<string, unknown> => (
	typeof value === "object" && value !== null && !Array.isArray( value )
);
const Identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;
const Types: string[] = [
	EModuleType.Runtime,
	EModuleType.Editor,
	EModuleType.Developer,
];
const Phases: string[] = [...LoadingPhases, EModuleLoadingPhase.None];
const Threads: string[] = [
	EModuleThread.Main,
	EModuleThread.GameLogic,
	EModuleThread.Any,
];

function ReadModule( raw: unknown, kind = "project" ): FProjectModule {
	if ( !IsObject( raw ) || typeof raw["Name"] !== "string" ) {
		throw new CSProjectError( "a module has no Name", kind );
	}
	const name = raw["Name"];

	if ( typeof raw["Entry"] !== "string" ) {
		throw new CSProjectError( `module "${ name }" has no Entry`, kind );
	}
	const type = raw["Type"] ?? EModuleType.Runtime;

	if ( !Types.includes( type as string ) ) {
		throw new CSProjectError(
			`module "${ name }" has an unknown Type "${ String( type ) }"`,
		);
	}
	const phase = raw["LoadingPhase"] ?? EModuleLoadingPhase.Default;

	if ( !Phases.includes( phase as string ) ) {
		throw new CSProjectError(
			`module "${ name }" has an unknown LoadingPhase `
				+ `"${ String( phase ) }"`,
		);
	}
	const thread = raw["Thread"] ?? EModuleThread.GameLogic;

	if ( !Threads.includes( thread as string ) ) {
		throw new CSProjectError(
			`module "${ name }" has an unknown Thread "${ String( thread ) }"`,
		);
	}
	const dependencies = Array.isArray( raw["Dependencies"] )
		? raw["Dependencies"].filter(
			( d ): d is string => typeof d === "string",
		)
		: [];

	if ( raw["Rules"] !== undefined && typeof raw["Rules"] !== "string" ) {
		throw new CSProjectError(
			`module "${ name }" has Rules that are not a path`,
			kind,
		);
	}
	return {
		Name: name,
		Type: type as EModuleType,
		LoadingPhase: phase as EModuleLoadingPhase,
		Primary: raw["Primary"] === true,
		Dependencies: dependencies,
		Thread: thread as EModuleThread,
		Entry: raw["Entry"],
		...( typeof raw["Rules"] === "string" ? { Rules: raw["Rules"] } : {} ),
	};
}

function ReadPlugin( raw: unknown ): FPluginReference {
	if ( !IsObject( raw ) || typeof raw["Name"] !== "string" ) {
		throw new CSProjectError( "a plugin reference needs a Name" );
	}
	return { Name: raw["Name"], Enabled: raw["Enabled"] !== false };
}

/**
 * A project or plugin name (an identifier) as words for the UI: "GamesSample"
 * is "Games Sample", "MyRPGGame" "My RPG Game".
 */
export function ToFriendlyName( name: string ): string {
	return name
		.replace( /_/g, " " )
		.replace( /([a-z])([A-Z0-9])/g, "$1 $2" )
		.replace( /([0-9])([A-Za-z])/g, "$1 $2" )
		.replace( /([A-Z]+)([A-Z][a-z])/g, "$1 $2" );
}

/** Reads a .cseproject; throws "Not a project file: ..." with what is wrong. */
export function ParseProject( text: string ): FCseProject {
	let raw: unknown;

	try {
		raw = JSON.parse( text );
	} catch {
		throw new CSProjectError( "not JSON" );
	}
	const record = IsObject( raw ) ? raw : {};
	const version = typeof record["FileVersion"] === "number"
		? record["FileVersion"]
		: ProjectFileVersion;

	if ( version > ProjectFileVersion ) {
		throw new CSProjectError(
			`FileVersion ${ version } is newer than this engine understands `
				+ `(${ ProjectFileVersion })`,
		);
	}
	if ( typeof record["Name"] !== "string" ) {
		throw new CSProjectError( "Name must be a string" );
	}
	if ( !Identifier.test( record["Name"] ) ) {
		throw new CSProjectError(
			`Name "${ record["Name"] }" must be an identifier (letters, `
				+ "digits, "
				+ "_; not starting with a digit)",
		);
	}
	const genre = record["Genre"] ?? EProjectGenre.Blank;
	const kind = record["Kind"] ?? EProjectKind.Game;

	if ( kind !== EProjectKind.Game && kind !== EProjectKind.Program ) {
		throw new CSProjectError( `unknown Kind "${ String( kind ) }"` );
	}

	if ( !Genres.includes( genre as EProjectGenre ) ) {
		throw new CSProjectError( `unknown Genre "${ String( genre ) }"` );
	}
	if ( record["Modules"] !== undefined
		&& !Array.isArray( record["Modules"] ) ) {
		throw new CSProjectError( "Modules must be a list" );
	}
	const modules = ( ( record["Modules"] as unknown[] | undefined )
		?? [] ).map( ( m ) => ReadModule( m ) );

	if ( modules.filter( ( m ) => m.Primary ).length > 1 ) {
		throw new CSProjectError( "more than one primary game module" );
	}
	const input = ReadInput( record["Input"] );
	const data = ReadData( record["Data"] );
	const ui = IsObject( record["Ui"] ) ? record["Ui"] : {};

	if ( ui["Manifest"] !== undefined && typeof ui["Manifest"] !== "string" ) {
		throw new CSProjectError( "Ui.Manifest must be a path" );
	}
	const theme = ui["Theme"] === undefined
		? undefined
		: ReadTheme( ui["Theme"] );

	return {
		FileVersion: version,
		Name: record["Name"],
		Description: typeof record["Description"] === "string"
			? record["Description"]
			: "",
		Template: typeof record["Template"] === "string"
			? record["Template"]
			: "",
		Genre: genre as EProjectGenre,
		...( kind === EProjectKind.Program
			? { Kind: EProjectKind.Program }
			: {} ),
		Modules: modules,
		Plugins: ( Array.isArray( record["Plugins"] )
			? record["Plugins"]
			: [] ).map( ReadPlugin ),
		Ui: {
			Manifest: ( ui["Manifest"] as string | undefined )
				?? "Content/UI/Ui.manifest.json",
			...( theme ? { Theme: theme } : {} ),
		},
		Input: input,
		Data: data,
	};
}

function ReadTheme( raw: unknown ): FProjectTheme {
	if ( !IsObject( raw )
		|| typeof raw["Kit"] !== "string"
		|| typeof raw["Theme"] !== "string" ) {
		throw new CSProjectError( "Ui.Theme must be { Kit, Theme, Tailwind? }" );
	}
	const tailwind = raw["Tailwind"];

	if ( tailwind === undefined ) {
		return { Kit: raw["Kit"], Theme: raw["Theme"] };
	}
	if ( !IsObject( tailwind )
		|| typeof tailwind["Accent"] !== "string"
		|| typeof tailwind["Neutral"] !== "string"
		|| typeof tailwind["Dark"] !== "boolean"
		|| typeof tailwind["Radius"] !== "string" ) {
		throw new CSProjectError(
			"Ui.Theme.Tailwind must be { Accent, Neutral, Dark, Radius }",
		);
	}
	return {
		Kit: raw["Kit"],
		Theme: raw["Theme"],
		Tailwind: {
			Accent: tailwind["Accent"],
			Neutral: tailwind["Neutral"],
			Dark: tailwind["Dark"],
			Radius: tailwind["Radius"],
		},
	};
}

function ReadData( raw: unknown ): FCseProject["Data"] {
	if ( raw !== undefined && !Array.isArray( raw ) ) {
		throw new CSProjectError( "Data must be a list" );
	}
	const assets = ( ( raw as unknown[] | undefined )
		?? [] ).map( ( entry ) => {
		if ( !IsObject( entry ) || typeof entry["Id"] !== "string" ) {
			throw new CSProjectError( "a data asset has no Id" );
		}
		if ( !Identifier.test( entry["Id"] ) ) {
			throw new CSProjectError(
				`data asset Id "${ entry["Id"] }" must be an identifier`,
			);
		}
		if ( typeof entry["Path"] !== "string" ) {
			throw new CSProjectError(
				`data asset "${ entry["Id"] }" has no Path`,
			);
		}
		return { Id: entry["Id"], Path: entry["Path"] };
	} );
	const ids = new Set<string>();

	for ( const { Id } of assets ) {
		if ( ids.has( Id ) ) {
			throw new CSProjectError( `two data assets are called "${ Id }"` );
		}
		ids.add( Id );
	}
	return assets;
}

function ReadInput( raw: unknown ): FCseProject["Input"] {
	const record = IsObject( raw ) ? raw : {};

	if ( record["Manifests"] !== undefined
		&& !Array.isArray( record["Manifests"] ) ) {
		throw new CSProjectError( "Input.Manifests must be a list" );
	}
	const manifests = ( ( record["Manifests"] as unknown[] | undefined )
		?? [] ).map( ( entry ) => {
		if ( !IsObject( entry ) || typeof entry["Id"] !== "string" ) {
			throw new CSProjectError( "an input manifest has no Id" );
		}
		if ( typeof entry["Path"] !== "string" ) {
			throw new CSProjectError(
				`input manifest "${ entry["Id"] }" has no Path`,
			);
		}
		return { Id: entry["Id"], Path: entry["Path"] };
	} );
	const ids = new Set<string>();

	for ( const { Id } of manifests ) {
		if ( ids.has( Id ) ) {
			throw new CSProjectError(
				`two input manifests are called "${ Id }"`,
			);
		}
		ids.add( Id );
	}
	const fallback = manifests[0]?.Id ?? "";
	const chosen = typeof record["Default"] === "string"
		? record["Default"]
		: fallback;

	if ( manifests.length > 0 && !ids.has( chosen ) ) {
		throw new CSProjectError(
			`Input.Default "${ chosen }" is not one of its input manifests`,
		);
	}
	return {
		Manifests: manifests,
		Default: manifests.length > 0 ? chosen : "",
	};
}

/** Reads a .cseplugin; throws "Not a plugin file: ..." with what is wrong. */
export function ParsePlugin( text: string ): FCsePlugin {
	let raw: unknown;

	try {
		raw = JSON.parse( text );
	} catch {
		throw new CSProjectError( "not JSON", "plugin" );
	}
	const record = IsObject( raw ) ? raw : {};

	if ( typeof record["Name"] !== "string" ) {
		throw new CSProjectError( "Name must be a string", "plugin" );
	}
	const text_ = (
		key: string,
		fallback: string,
	): string => ( typeof record[key] === "string"
		? record[key] as string
		: fallback );

	return {
		FileVersion: typeof record["FileVersion"] === "number"
			? record["FileVersion"]
			: ProjectFileVersion,
		Name: record["Name"],
		FriendlyName: text_( "FriendlyName", record["Name"] ),
		Version: text_( "Version", "1.0" ),
		Description: text_( "Description", "" ),
		Category: text_( "Category", "" ),
		EnabledByDefault: record["EnabledByDefault"] === true,
		Modules: ( Array.isArray( record["Modules"] )
			? record["Modules"]
			: [] ).map( ( m ) => ReadModule( m, "plugin" ) ),
		Plugins: ( Array.isArray( record["Plugins"] )
			? record["Plugins"]
			: [] ).map( ReadPlugin ),
	};
}

/**
 * A .cseproject's text: a module's dependencies are left out when it has none
 * listed (its rules file says them).
 */
export function SerializeProject( project: FCseProject ): string {
	const modules = project.Modules.map( ( module ) => {
		if ( module.Dependencies.length > 0 ) {
			return module;
		}
		const rest: Partial<FProjectModule> = { ...module };

		delete rest.Dependencies;
		return rest;
	} );

	return `${ JSON.stringify( { ...project, Modules: modules }, null, 2 ) }\n`;
}

/** @deprecated Use FCseProject. */
export type { FCseProject as CseProject };

/** @deprecated Use FCsePlugin. */
export type { FCsePlugin as CsePlugin };

/** @deprecated Use FProjectModule. */
export type { FProjectModule as ProjectModule };

/** @deprecated Use FProjectTheme. */
export type { FProjectTheme as ProjectTheme };
