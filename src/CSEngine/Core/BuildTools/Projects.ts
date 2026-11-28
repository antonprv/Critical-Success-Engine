// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import {
	Genres,
	ParseProject,
	EProjectKind,
	SerializeProject,
	type EProjectGenre,
} from "../Source/Engine/Projects/ProjectDescriptor.ts";

/**
 * Projects on this machine, as Unreal's launcher knows them: a per-user
 * registry of .cseproject files, the engine's templates, and creating a project
 * from a template. Used by the engine's build and by the editor tools.
 */

/**
 * The placeholder a template uses for the project's name, in file names and in
 * text.
 */
export const TemplateToken = "TemplateProject";

export interface FRegisteredProject {
	Name: string;
	/** The project's .cseproject (absolute). */
	File: string;
	Template: string;
	Genre: string;
	/** When it was last registered or opened (ISO time). */
	LastOpened: string;
}

export interface FProjectRegistry { Projects: FRegisteredProject[]; }

export interface FTemplateInfo {
	Name: string;
	Title: string;
	Description: string;
	Genre: EProjectGenre;
	/** A game's template or a program's (S6-14: desktop only, no engine). */
	Kind: EProjectKind;
	Order: number;
	Directory: string;
}

export interface FCreateProjectOptions {
	TemplatesDirectory: string;
	Template: string;
	Name: string;
	/** The folder the project's own folder is created in. */
	Location: string;
	Registry: string;
	Now?: Date;
	/**
	 * The engine's repository (where a project's C# scripts find the engine,
	 * and its code style comes from); by default the one around the templates.
	 */
	EngineRoot?: string;
}

const IsObject = ( value: unknown ): value is Record<string, unknown> => (
	typeof value === "object" && value !== null && !Array.isArray( value )
);
const Identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;
const Reserved = ["engine", "core", "ui", "editor", "modules", "templates"];
const TextFiles = [
	".contract",
	".ts",
	".cs",
	".csproj",
	".props",
	".vue",
	".json",
	".cseproject",
	".md",
	".html",
	".css",
	".txt",
];

//#region registry

/** Projects.json in the user's settings folder (or CSE_PROJECTS_REGISTRY). */
export function RegistryPath(
	system: {
		platform?: string;
		env?: Record<string, string | undefined>;
		home?: string;
	} = {},
): string {
	const {
		platform = process.platform,
		env = process.env,
		home = homedir(),
	} = system;

	if ( env["CSE_PROJECTS_REGISTRY"] ) {
		return env["CSE_PROJECTS_REGISTRY"];
	}
	const settings = platform === "win32"
		? env["APPDATA"] ?? join( home, "AppData", "Roaming" )
		: platform === "darwin" ? join( home, "Library", "Application Support" )
			: env["XDG_CONFIG_HOME"] ?? join( home, ".config" );

	return join( settings, "CriticalSuccessEngine", "Projects.json" );
}

/**
 * The registry; a missing file is an empty registry, a damaged one is an error
 * (never silently replaced).
 */
export function ReadRegistry( registry: string ): FProjectRegistry {
	if ( !existsSync( registry ) ) {
		return { Projects: [] };
	}
	let raw: unknown;

	try {
		raw = JSON.parse( readFileSync( registry, "utf8" ) );
	} catch {
		throw new Error(
			`The project registry ${ registry } is damaged: not JSON`,
		);
	}
	const entries = IsObject( raw ) && Array.isArray( raw["Projects"] )
		? raw["Projects"]
		: [];

	return {
		Projects: entries.filter(
			( e ): e is Record<string, unknown> => IsObject( e )
				&& typeof e["Name"] === "string"
				&& typeof e["File"] === "string",
		).map( ( e ) => ( {
			Name: e["Name"] as string, File: e["File"] as string,
			Template: String( e["Template"] ?? "" ),
			Genre: String( e["Genre"] ?? "" ),
			LastOpened: String( e["LastOpened"] ?? "" ),
		} ) ),
	};
}

function WriteRegistry( registry: string, contents: FProjectRegistry ): void {
	mkdirSync( dirname( registry ), { recursive: true } );
	writeFileSync( registry, `${ JSON.stringify( contents, null, 2 ) }\n` );
}

/**
 * Adds a project (by its .cseproject), or refreshes it if it is registered
 * already.
 */
export function RegisterProject(
	registry: string,
	projectFile: string,
	now = new Date(),
): FRegisteredProject {
	const contents = ReadRegistry( registry );
	const file = resolve( projectFile );
	const project = ParseProject( readFileSync( file, "utf8" ) );
	const entry: FRegisteredProject = {
		Name: project.Name,
		File: file,
		Template: project.Template,
		Genre: project.Genre,
		LastOpened: now.toISOString(),
	};
	WriteRegistry(
		registry,
		{
			Projects: [
				...contents.Projects.filter( ( p ) => p.File !== file ),
				entry,
			],
		},
	);
	return entry;
}

/** A registered project by name or by its .cseproject path. */
export function FindProject(
	registry: string,
	nameOrFile: string,
): FRegisteredProject | undefined {
	const file = resolve( nameOrFile );

	return ReadRegistry( registry ).Projects
		.find( ( p ) => p.Name === nameOrFile || p.File === file );
}

/** Every registered project, and whether its file is still there. */
export function ListProjects( registry: string ): ( FRegisteredProject
	& { Exists: boolean; } )[] {
	return ReadRegistry( registry ).Projects
		.map( ( p ) => ( { ...p, Exists: existsSync( p.File ) } ) );
}

export function UnregisterProject(
	registry: string,
	nameOrFile: string,
): boolean {
	const found = FindProject( registry, nameOrFile );

	if ( !found ) {
		return false;
	}
	WriteRegistry(
		registry,
		{
			Projects: ReadRegistry( registry ).Projects
				.filter( ( p ) => p.File !== found.File ),
		},
	);
	return true;
}

//#endregion

//#region templates and new projects

/**
 * The templates in a folder (each has a Template.json), by their Order, then
 * title.
 */
export function ListTemplates( templatesDirectory: string ): FTemplateInfo[] {
	if ( !existsSync( templatesDirectory ) ) {
		return [];
	}
	const templates: FTemplateInfo[] = [];

	for ( const name of readdirSync( templatesDirectory ) ) {
		const descriptor = join( templatesDirectory, name, "Template.json" );

		if ( !existsSync( descriptor ) ) {
			continue;
		}
		let raw: unknown;

		try {
			raw = JSON.parse( readFileSync( descriptor, "utf8" ) );
		} catch {
			continue;
		}
		if ( !IsObject( raw )
			|| !Genres.includes( raw["Genre"] as EProjectGenre ) ) {
			continue;
		}
		templates.push( {
			Name: String( raw["Name"] ), Title: String( raw["Title"] ),
			Description: String( raw["Description"] ?? "" ),
			Genre: raw["Genre"] as EProjectGenre,
			Kind: raw["Kind"] === EProjectKind.Program
				? EProjectKind.Program
				: EProjectKind.Game,
			Order: typeof raw["Order"] === "number" ? raw["Order"] : 100,
			Directory: join( templatesDirectory, name ),
		} );
	}
	return templates.sort(
		( a, b ) => a.Order - b.Order || a.Title.localeCompare( b.Title ),
	);
}

/** Why a name can't be a project's, or null. */
export function ProjectNameProblem( name: string ): string | null {
	if ( name === "" ) {
		return "A project needs a name";
	}
	if ( !Identifier.test( name ) ) {
		return "A project name is an identifier: letters, digits and _, not "
			+ "starting with a digit";
	}
	if ( Reserved.includes( name.toLowerCase() ) ) {
		return `"${ name }" is the name of an engine module`;
	}
	return null;
}

/**
 * Build output a template may hold (its C# scripts built in place): not copied.
 */
const BuildOutput = ["Binaries", "obj", "bin", "node_modules", ".cse"];

/** A new project's .gitignore: build output and the machine's own settings. */
const ProjectGitIgnore = [
	"# Build output (the C# scripts build into Binaries/Scripts and obj)",
	"Binaries/",
	"obj/",
	"bin/",
	"node_modules/",
	"# Where the engine is on this machine (written when the project was "
		+ "created; the editor extension keeps it up to date)",
	".cse/",
	"",
].join( "\n" );

/**
 * A game's code style: the engine's (src/CSEngine/.editorconfig), the same
 * rules for C# and TypeScript, without the engine's own file header and
 * without the sections about the engine's own folders.
 */
export function ProjectEditorConfig( engine: string ): string {
	const lines: string[] = [];

	for ( const line of engine.split( "\n" ) ) {
		// a section for a path of the engine: the rest is the engine's own
		if ( /^\[.*\/.*\]/.test( line ) ) {
			break;
		}
		if ( /^file_header_template|IDE0073/.test( line ) ) {
			continue;
		}
		lines.push( line );
	}
	// comments that introduced the dropped section
	while ( lines.length > 0 && /^#|^\s*$/.test( lines.at( -1 )! ) ) {
		lines.pop();
	}
	return "# The engine's code style for games made with it (made from the "
		+ "engine's src/CSEngine/.editorconfig).\n"
		+ `${ lines.join( "\n" ) }\n`;
}

/**
 * Copies a template folder, putting the project's name where the template says
 * TemplateProject.
 */
function CopyTemplate(
	source: string,
	target: string,
	name: string,
	root = true,
): void {
	mkdirSync( target, { recursive: true } );
	for ( const entry of readdirSync( source ) ) {
		if ( root && entry === "Template.json"
			|| BuildOutput.includes( entry ) ) {
			continue;
		}
		const from = join( source, entry );
		const to = join( target, entry.replaceAll( TemplateToken, name ) );

		if ( statSync( from ).isDirectory() ) {
			CopyTemplate( from, to, name, false );
		}
		else if ( TextFiles.includes( extname( from ) ) ) {
			writeFileSync(
				to,
				readFileSync( from, "utf8" ).replaceAll( TemplateToken, name ),
			);
		}
		else {
			copyFileSync( from, to );
		}
	}
}

/**
 * What a new project gets besides the template: an ignore list, the engine's
 * code style, and (with C# scripts) where the engine is.
 */
function WriteProjectSetup( directory: string, engineRoot: string ): void {
	writeFileSync( join( directory, ".gitignore" ), ProjectGitIgnore );
	const style = join( engineRoot, "src/CSEngine/.editorconfig" );

	if ( existsSync( style ) ) {
		writeFileSync(
			join( directory, ".editorconfig" ),
			ProjectEditorConfig( readFileSync( style, "utf8" ) ),
		);
	}
	SyncEngineProps( directory, engineRoot );
}

/** .cse/Engine.props: where a project's C# scripts find the engine. */
export function EnginePropsXml( engineRoot: string ): string {
	return [
		"<Project>",
		"\t<!-- Where the engine is: the project's C# scripts build against it "
			+ "(written when the project was created; the editor extension "
			+ "keeps it up to date). -->",
		"\t<PropertyGroup>",
		`\t\t<CSEnginePath>${ engineRoot }</CSEnginePath>`,
		"\t</PropertyGroup>",
		"</Project>",
		"",
	].join( "\n" );
}

/**
 * Points a project's C# scripts at the engine: writes .cse/Engine.props when
 * the project has a .csproj and the file says something else. Returns whether
 * it wrote.
 */
export function SyncEngineProps(
	directory: string,
	engineRoot: string,
): boolean {
	if ( !readdirSync( directory ).some( ( f ) => f.endsWith( ".csproj" ) ) ) {
		return false;
	}
	const file = join( directory, ".cse", "Engine.props" );
	const xml = EnginePropsXml( engineRoot );

	if ( existsSync( file ) && readFileSync( file, "utf8" ) === xml ) {
		return false;
	}
	mkdirSync( dirname( file ), { recursive: true } );
	writeFileSync( file, xml );
	return true;
}

/**
 * A new project from a template, registered so the engine and the tools know
 * it.
 */
export function CreateProject( options: FCreateProjectOptions ): {
	Directory: string;
	File: string;
} {
	const problem = ProjectNameProblem( options.Name );

	if ( problem ) {
		throw new Error( problem );
	}
	const template = ListTemplates( options.TemplatesDirectory )
		.find( ( t ) => t.Name === options.Template );

	if ( !template ) {
		throw new Error(
			`There is no template "${ options.Template }" `
				+ `in ${ options.TemplatesDirectory }`,
		);
	}
	const directory = resolve( options.Location, options.Name );

	if ( existsSync( directory ) ) {
		throw new Error( `${ directory } already exists` );
	}

	CopyTemplate( template.Directory, directory, options.Name );
	const file = join( directory, `${ options.Name }.cseproject` );
	const project = ParseProject( readFileSync( file, "utf8" ) );
	writeFileSync(
		file,
		SerializeProject(
			{ ...project, Template: template.Name, Genre: template.Genre },
		),
	);
	WriteProjectSetup(
		directory,
		options.EngineRoot ?? resolve( options.TemplatesDirectory, "../.." ),
	);
	RegisterProject( options.Registry, file, options.Now );
	return { Directory: directory, File: file };
}

//#endregion

/** @deprecated Use FRegisteredProject. */
export type { FRegisteredProject as RegisteredProject };

/** @deprecated Use FProjectRegistry. */
export type { FProjectRegistry as ProjectRegistry };

/** @deprecated Use FTemplateInfo. */
export type { FTemplateInfo as TemplateInfo };

/** @deprecated Use FCreateProjectOptions. */
export type { FCreateProjectOptions as CreateProjectOptions };
