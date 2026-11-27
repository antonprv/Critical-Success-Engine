/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	ReadModuleRules,
	RulesFileOf,
	RulesTargetOf,
} from "../BuildTools/ModuleRulesFiles";
import {
	EnabledPlugins,
	EngineModuleEntries,
	EngineParts,
	ModuleOfFile,
	PartSource,
	PartVirtualPrefix,
	ProjectHasModule,
	ProjectModuleSource,
	ProjectPlugin,
	ProjectVirtualId,
	ProjectRules,
	ResolveProject,
} from "../BuildTools/ProjectPlugin";
import { CreateProject, ListTemplates } from "../BuildTools/Projects";
import { ParseProject } from "../Source/Engine/Projects/ProjectDescriptor";
import {
	ApplyRules,
	CheckModuleGraph,
	EnabledModules,
	EngineModuleNames,
	ExpandEngine,
	RulesFileName,
	VisibleModules,
	type FModuleRulesTarget,
	type FRulesNode,
} from "../Source/Engine/Modules/ModuleRules";

const Web: FModuleRulesTarget = {
	Platform: "Web",
	Configuration: "Prod",
	Target: "Game",
};
const Desktop: FModuleRulesTarget = { ...Web, Platform: "Desktop" };
/** "Engine": the core and every optional module. */
const All = [ "Engine", "Physics", "Sdf", "CSharpScripting", "Audio", "CSRender" ];

let sandbox = "";

beforeEach( () => {
	sandbox = mkdtempSync( join( tmpdir(), "cse-module-rules-" ) );
} );
afterEach( () => rmSync( sandbox, { recursive: true, force: true } ) );

function Write( path: string, text: string ): string {
	mkdirSync( resolve( path, ".." ), { recursive: true } );
	writeFileSync( path, text );
	return path;
}

const Node = (
	name: string,
	publicNames: string[] = [],
	privateNames: string[] = [],
): FRulesNode => ( {
	Name: name,
	Rules: { Public: publicNames, Private: privateNames },
} );

describe( "a module's rules (<Module>.Build.ts)", () => {
	it( "are its dependencies, public and private, maybe by the build", () => {
		expect( ApplyRules( {}, Web, "A.Build.ts" ) )
			.toEqual( { Public: [], Private: [] } );
		expect( ApplyRules(
			{
				PublicDependencies: [ "Engine", "Engine" ],
				PrivateDependencies: [ "Saves", "Engine" ],
			},
			Web,
			"A.Build.ts",
		) ).toEqual( { Public: [ "Engine" ], Private: [ "Saves" ] } );
		const rules = ( target: FModuleRulesTarget ) => ( {
			PublicDependencies: [ "Engine" ],
			PrivateDependencies: target.Platform === "Desktop"
				? [ "Saves" ]
				: [],
		} );

		expect( ApplyRules( rules, Web, "A.Build.ts" ).Private ).toEqual( [] );
		expect( ApplyRules( rules, Desktop, "A.Build.ts" ).Private )
			.toEqual( [ "Saves" ] );
		expect( RulesFileName( "Starfall" ) ).toBe( "Starfall.Build.ts" );
	} );

	it( "say what is wrong with a file", () => {
		const reason = ( rules: unknown ): string => {
			try {
				ApplyRules( rules, Web, "A.Build.ts" );
				return "read";
			} catch ( error ) {
				return ( error as Error ).message;
			}
		};

		expect( reason( null ) ).toMatch( /^A\.Build\.ts: the default export/ );
		expect( reason( () => 3 ) ).toMatch( /the default export/ );
		expect( reason( { Public: [] } ) )
			.toBe( "A.Build.ts: unknown rules Public" );
		expect( reason( { PublicDependencies: "Engine" } ) ).toBe(
			"A.Build.ts: PublicDependencies must be a list of module names",
		);
		expect( reason( { PrivateDependencies: [ 1 ] } ) ).toBe(
			"A.Build.ts: PrivateDependencies must be a list of module names",
		);
	} );

	it( "put \"Engine\" as every module of the engine", () => {
		expect( EngineModuleNames ).toEqual( All );
		expect( ExpandEngine( [ "Engine", "UIHost" ] ) )
			.toEqual( [ ...All, "UIHost" ] );
		expect( ExpandEngine( [ "Engine", "Physics" ], [ "Core", "Physics" ] ) )
			.toEqual( [ "Core", "Physics" ] );
	} );
} );

describe( "the modules' dependencies", () => {
	it( "must name modules that are there, without cycles", () => {
		expect( CheckModuleGraph( [
			Node( "Engine" ),
			Node( "Game", [ "Engine" ] ),
		] ) ).toEqual( [] );
		expect( CheckModuleGraph( [ Node( "Game", [ "Physics" ] ) ] ) ).toEqual( [
			"Module \"Game\" depends on \"Physics\", which is not a module of "
				+ "the project, its plugins or the engine",
		] );
		expect( CheckModuleGraph( [
			Node( "A", [ "B" ] ),
			Node( "B", [], [ "C" ] ),
			Node( "C", [ "A" ] ),
			Node( "Self", [], [ "Self" ] ),
		] ) ).toEqual( [
			"Circular module dependency: A -> B -> C -> A",
			"Circular module dependency: Self -> Self",
		] );
	} );

	it(
		"let a module see its own and what they share publicly, not what "
			+ "they keep private",
		() => {
			const nodes = [
				Node( "Engine" ),
				Node( "Physics", [ "Engine" ], [ "Bepu" ] ),
				Node( "Bepu" ),
				Node( "Sdf", [ "Physics" ] ),
				Node( "Game", [ "Sdf" ], [ "Saves" ] ),
				Node( "Saves", [ "Game" ] ),
			];

			expect( VisibleModules( "Game", nodes ) )
				.toEqual( [ "Sdf", "Physics", "Engine", "Saves" ] );
			expect( VisibleModules( "Physics", nodes ) )
				.toEqual( [ "Engine", "Bepu" ] );
			expect( VisibleModules( "Nobody", nodes ) ).toEqual( [] );
			// a dependency that isn't there (CheckModuleGraph reports it)
			expect( VisibleModules( "Lone", [ Node( "Lone", [ "Ghost" ] ) ] ) )
				.toEqual( [ "Ghost" ] );
		},
	);
} );

describe( "rules files on disk", () => {
	it( "are read for the build: the platform, the configuration", () => {
		expect( RulesTargetOf( "production", {} ) ).toEqual( Web );
		expect( RulesTargetOf( "development", { CSE_PLATFORM: "Desktop" } ) )
			.toEqual( { Platform: "Desktop", Configuration: "Dev", Target: "Game" } );
		expect( RulesTargetOf( "production" ).Target ).toBe( "Game" );
		expect( RulesTargetOf( "test", {} ).Configuration ).toBe( "Test" );
		expect( RulesFileOf( "Starfall", join( "Source", "StarfallModule.ts" ) ) )
			.toBe( join( "Source", "Starfall.Build.ts" ) );
	} );

	it( "sit next to a module's entry, plain TypeScript", async () => {
		const entry = join( sandbox, "Source", "StarfallModule.ts" );

		Write( join( sandbox, "Source", "Starfall.Build.ts" ), [
			"import type { ModuleRules } from \"@cse/core/build\";",
			"export default ( ( target ) => ( {",
			"\tPublicDependencies: [ \"Engine\" ],",
			"\tPrivateDependencies: target.Platform === \"Desktop\" ? [ \"Saves\" ] : [],",
			"} ) ) satisfies ModuleRules;",
		].join( "\n" ) );
		expect( await ReadModuleRules( "Starfall", entry, [], Desktop ) )
			.toEqual( {
				Public: All,
				Private: [ "Saves" ],
				File: join( sandbox, "Source", "Starfall.Build.ts" ),
			} );
		// as written: an engine module's own rules ("Engine" is the core there)
		expect( ( await ReadModuleRules( "Starfall", entry, [], Desktop, undefined, false ) ).Public )
			.toEqual( [ "Engine" ] );
		// none: what an older .cseproject lists, as public
		expect( await ReadModuleRules( "Other", entry, [ "Engine" ], Web ) )
			.toEqual( { Public: All, Private: [], File: null } );
	} );

	it( "may be named by the descriptor; a broken one fails the build", async () => {
		const entry = join( sandbox, "Source", "AModule.ts" );
		const named = Write( join( sandbox, "Rules", "Shared.Build.ts" ), "export default {};" );

		expect( ( await ReadModuleRules( "A", entry, [], Web, named ) ).File )
			.toBe( named );
		await expect( ReadModuleRules( "A", entry, [], Web, join( sandbox, "None.Build.ts" ) ) )
			.rejects.toThrow( /Module "A": its rules file .*None\.Build\.ts is not there/ );
		const broken = Write( join( sandbox, "Source", "A.Build.ts" ), "export default {" );

		await expect( ReadModuleRules( "A", entry, [], Web ) )
			.rejects.toThrow( `${ broken } could not be read` );
		Write( broken, "export default { Dependencies: [] };" );
		await expect( ReadModuleRules( "A", entry, [], Web ) )
			.rejects.toThrow( "unknown rules Dependencies" );
	} );
} );

describe( "a build's rules", () => {
	function Project( modules: unknown[] ): string {
		Write( join( sandbox, "Starfall", "Starfall.cseproject" ), JSON.stringify( {
			FileVersion: 1, Name: "Starfall", Modules: modules,
		} ) );
		return join( sandbox, "Starfall" );
	}

	it(
		"are the engine's, the project's, the plugins': into the descriptors",
		async () => {
			const directory = Project( [
				{ Name: "Starfall", Primary: true, Entry: "Source/StarfallModule.ts" },
				{ Name: "Legacy", Dependencies: [ "Engine" ], Entry: "Source/Legacy.ts" },
				{ Name: "Shared", Entry: "Source/Shared.ts", Rules: "Rules/Shared.Build.ts" },
			] );

			Write( join( directory, "Source", "Starfall.Build.ts" ), "export default { PublicDependencies: [ \"Engine\" ], PrivateDependencies: [ \"UIGame\" ] };" );
			Write( join( directory, "Rules", "Shared.Build.ts" ), "export default { PrivateDependencies: [ \"Starfall\" ] };" );
			const plugins = join( sandbox, "Plugins" );

			Write( join( plugins, "UI", "UI.cseplugin" ), JSON.stringify( {
				Name: "UI", EnabledByDefault: true,
				Modules: [ { Name: "UIGame", Entry: "Source/Game.ts", Rules: "Source/UIGame.Build.ts" }, { Name: "UIHost", Entry: "Source/Host.ts" } ],
			} ) );
			Write( join( plugins, "UI", "Source", "UIGame.Build.ts" ), "export default { PublicDependencies: [ \"Engine\" ] };" );
			Write( join( plugins, "UI", "Source", "UIHost.Build.ts" ), "export default { PublicDependencies: [ \"Engine\" ] };" );
			const resolved = ResolveProject( directory, { Registry: join( sandbox, "r.json" ), Default: "" } );
			const rules = await ProjectRules( resolved, [ plugins ], Web );

			expect( rules.Engine.get( "Engine" ) ).toMatchObject( { Public: [], Private: [] } );
			expect( rules.Engine.get( "Sdf" ) ).toMatchObject( { Public: [ "Engine", "Physics", "CSRender" ], Private: [] } );
			expect( rules.Project.get( "Starfall" ) ).toMatchObject( { Public: All, Private: [ "UIGame" ] } );
			expect( rules.Project.get( "Legacy" ) ).toEqual( { Public: All, Private: [], File: null } );
			expect( rules.Plugins.get( "UI/UIGame" ) ).toMatchObject( { Public: All } );
			expect( rules.EnabledEngine ).toEqual( All );
			const source = ProjectModuleSource( resolved, [ plugins ], undefined, rules );

			const descriptors = source.slice(
				source.indexOf( "export const ProjectModules" ),
				source.indexOf( "export const UiManifest" ),
			);

			expect( descriptors ).toContain( "\"CSRender\",\n    \"UIGame\"\n  ],\n  \"Thread\": \"GameLogic\",\n  \"PublicDependencies\": [\n    \"Engine\"," );
			expect( descriptors ).toContain( "\"PrivateDependencies\": [\n    \"UIGame\"\n  ]" );
			// the rules file is the build's business, not the module's
			expect( descriptors ).not.toContain( "\"Rules\"" );
			expect( source ).toContain( "export const EngineModuleRules = {\n  \"Engine\": {\n    \"PublicDependencies\": [],\n    \"PrivateDependencies\": []\n  },\n  \"Physics\": {\n    \"PublicDependencies\": [\n      \"Engine\"\n    ]," );
			expect( source ).toContain( "export const EnabledEngineModules = [\n  \"Engine\",\n  \"Physics\"," );
			// no rules read: the descriptors as they are, the engine's empty
			expect( ProjectModuleSource( resolved, [ plugins ] ) ).toContain( "\"PublicDependencies\": []" );
			expect( EngineModuleEntries.map( ( module ) => module.Name ) )
				.toEqual( [
					...All, "WorldData", "WorldRuntime", "AIFacts", "AIExecution",
					"Navigation", "NavAir", "WorldPartition", "CompiledMaps",
					"LevelTransitions", "BakedLighting", "WorldPersistence", "MapPhysics", "Storage",
					"Save",
				] );
		},
	);

	it.each( [
		["legacy", [], []],
		["storage", ["Storage"], ["Storage"]],
		["save", ["Save"], ["Storage", "Save"]],
		["linear", ["MapPhysics", "BakedLighting"], ["Physics", "CompiledMaps", "WorldData", "WorldRuntime", "LevelTransitions", "BakedLighting", "MapPhysics"]],
		["open-world", ["WorldPartition", "WorldPersistence", "Physics", "Navigation", "AIExecution"], ["Physics", "WorldData", "WorldRuntime", "WorldPartition", "WorldPersistence", "Navigation", "AIFacts", "AIExecution"]],
		["air-only", ["NavAir"], ["Navigation", "NavAir"]],
		["scripted", ["AIExecution"], ["AIFacts", "AIExecution"]],
	] )( "resolves the exact engine module closure for %s", async ( _profile, requested, expected ) => {
		const directory = Project( [ { Name: "Starfall", Primary: true, Entry: "Source/StarfallModule.ts" } ] );
		Write( join( directory, "Source", "Starfall.Build.ts" ), `export default { PrivateDependencies: ${ JSON.stringify( requested ) } };` );
		const resolved = ResolveProject( directory, { Registry: join( sandbox, "r.json" ), Default: "" } );
		const rules = await ProjectRules( resolved, [], Web );
		expect( [...rules.EnabledEngine].sort() ).toEqual( ["Engine", "CSRender", ...expected].sort() );
	} );

	it( "rejects missing and cyclic dependencies declared in game rule files", async () => {
		const directory = Project( [
			{ Name: "Starfall", Primary: true, Entry: "Source/StarfallModule.ts" },
			{ Name: "Campaign", Entry: "Source/CampaignModule.ts" },
		] );
		const game = join( directory, "Source", "Starfall.Build.ts" );
		const campaign = join( directory, "Source", "Campaign.Build.ts" );
		Write( game, "export default { PrivateDependencies: [\"Unavailable\"] };" );
		Write( campaign, "export default {};" );
		const resolved = ResolveProject( directory, {
			Registry: join( sandbox, "r.json" ), Default: "",
		} );
		await expect( ProjectRules( resolved, [], Web ) ).rejects.toThrow(
			"Module \"Starfall\" depends on \"Unavailable\"",
		);
		Write( game, "export default { PrivateDependencies: [\"Campaign\"] };" );
		Write( campaign, "export default { PublicDependencies: [\"Starfall\"] };" );
		await expect( ProjectRules( resolved, [], Web ) ).rejects.toThrow(
			"Circular module dependency: Starfall -> Campaign -> Starfall",
		);
	} );

	it( "rejects a game dependency on a project editor module", async () => {
		const directory = Project( [
			{ Name: "Starfall", Primary: true, Entry: "Source/StarfallModule.ts" },
			{ Name: "CampaignTools", Type: "Editor", Entry: "Source/CampaignTools.ts" },
		] );
		Write(
			join( directory, "Source", "Starfall.Build.ts" ),
			"export default { PrivateDependencies: [\"CampaignTools\"] };",
		);
		const resolved = ResolveProject( directory, {
			Registry: join( sandbox, "r.json" ), Default: "",
		} );
		await expect( ProjectRules( resolved, [], Web ) ).rejects.toThrow(
			"Module \"Starfall\" depends on \"CampaignTools\"",
		);
		await expect( ProjectRules( resolved, [], { ...Web, Target: "Editor" } ) )
			.resolves.toHaveProperty( "Project" );
	} );

	it( "come with every game template, renamed with the new project", async () => {
		const templates = resolve( import.meta.dirname, "../../../Templates" );
		const games = ListTemplates( templates ).filter( ( template ) => template.Genre !== "Application" );

		expect( games.length ).toBeGreaterThanOrEqual( 5 );
		for ( const template of games ) {
			const created = CreateProject( {
				TemplatesDirectory: templates,
				Template: template.Name,
				Name: `My${ template.Name }`,
				Location: sandbox,
				Registry: join( sandbox, "Projects.json" ),
			} );
			const resolved = ResolveProject( created.Directory, { Registry: join( sandbox, "Projects.json" ), Default: "" } );
			const rules = await ProjectRules( resolved, [], Web );

			expect( rules.Project.get( `My${ template.Name }` ) ).toEqual( {
				Public: All,
				Private: [],
				File: join( created.Directory, "Source", `My${ template.Name }.Build.ts` ),
			} );
			// the .cseproject lists the module, its rules file says what it needs
			expect( readFileSync( created.File, "utf8" ) ).not.toContain( "Dependencies" );
		}
	} );

	it( "say which of the engine's modules the build has: what the project needs, on and on", async () => {
		const directory = Project( [ { Name: "Starfall", Primary: true, Entry: "Source/StarfallModule.ts" } ] );
		const rules = Write( join( directory, "Source", "Starfall.Build.ts" ), "export default {};" );
		const resolved = ResolveProject( directory, { Registry: join( sandbox, "r.json" ), Default: "" } );

		// nothing: the core and its renderer alone, only their loaders in the build
		const core = await ProjectRules( resolved, [], Web );

		expect( core.EnabledEngine ).toEqual( [ "Engine", "CSRender" ] );
		const source = ProjectModuleSource( resolved, [], undefined, core );

		const renderer = EngineModuleEntries.find( ( entry ) => entry.Name === "CSRender" )!;

		expect( source ).toContain( `export const EngineModuleLoaders = {\n  "Engine": () => import(${ JSON.stringify( EngineModuleEntries[0]!.Entry ) }),\n  "CSRender": () => import(${ JSON.stringify( renderer.Entry ) })\n};` );
		expect( source ).not.toContain( "PhysicsModule" );
		expect( source ).not.toContain( "WorldRuntimeModule" );
		Write( rules, "export default { PrivateDependencies: [\"WorldData\"] };" );
		expect( ( await ProjectRules( resolved, [], Web ) ).EnabledEngine )
			.toEqual( [ "Engine", "CSRender", "WorldData" ] );
		Write(
			rules, "export default { PrivateDependencies: [\"WorldRuntime\"] };",
		);
		const world = await ProjectRules( resolved, [], Web );

		expect( world.EnabledEngine )
			.toEqual( [ "Engine", "CSRender", "WorldData", "WorldRuntime" ] );
		expect( ProjectModuleSource( resolved, [], undefined, world ) )
			.toContain( "WorldRuntimeModule" );
		// the SDF world: and the physics that feels it
		Write( rules, "export default { PrivateDependencies: [ \"Sdf\" ] };" );
		expect( ( await ProjectRules( resolved, [], Web ) ).EnabledEngine ).toEqual( [ "Engine", "Physics", "Sdf", "CSRender" ] );
		// a plugin the project has on brings what its modules need
		Write( rules, "export default {};" );
		const plugins = join( sandbox, "Plugins" );

		Write( join( plugins, "Sound", "Sound.cseplugin" ), JSON.stringify( {
			Name: "Sound", EnabledByDefault: true, Modules: [ { Name: "Music", Entry: "Source/Music.ts" } ],
		} ) );
		Write( join( plugins, "Sound", "Source", "Music.Build.ts" ), "export default { PublicDependencies: [ \"Audio\" ] };" );
		expect( ( await ProjectRules( resolved, [ plugins ], Web ) ).EnabledEngine ).toEqual( [ "Engine", "Audio", "CSRender" ] );
	} );

	it( "are read for the build's mode; the engine's modules stay loaded", async () => {
		const directory = Project( [ { Name: "Starfall", Entry: "Source/StarfallModule.ts" } ] );

		Write( join( directory, "Source", "Starfall.Build.ts" ), [
			"export default ( ( target ) => ( {",
			"\tPrivateDependencies: target.Configuration === \"Dev\" ? [ \"Audio\" ] : [],",
			"} ) );",
		].join( "\n" ) );
		const Built = async ( mode: string ): Promise<string> => {
			const plugin = ProjectPlugin( { Request: directory, Registry: join( sandbox, "r.json" ), Default: "" } ) as unknown as {
				configResolved: ( config: { command: string; mode: string; } ) => void;
				load: ( id: string ) => Promise<string>;
			};

			plugin.configResolved( { command: "build", mode } );
			return plugin.load( `\0${ ProjectVirtualId }` );
		};

		expect( await Built( "development" ) ).toContain( "AudioModule" );
		expect( await Built( "production" ) ).not.toContain( "AudioModule" );
		for ( const Name of EngineModuleNames.slice( 1 ) ) {
			const module = ( await import( `../Source/Modules/${ Name }/${ Name }Module.ts` ) as {
				default: new () => { SupportsDynamicReloading(): boolean; };
			} ).default;

			expect( new module().SupportsDynamicReloading() ).toBe( false );
		}
	} );

	it( "give each engine module's parts to the threads: the part with the module, null without", async () => {
		expect( PartSource( "SdfRender", [ "Engine", "Physics", "Sdf" ] ) )
			.toMatch( /^export \{ Part \} from ".*RenderPart\.ts";\n$/ );
		expect( PartSource( "SdfRender", [ "Engine" ] ) ).toBe( "export const Part = null;\n" );
		expect( PartSource( "BakedLightingRender", ["Engine", "CSRender"] ) )
			.toBe( "export const Part = null;\n" );
		expect( PartSource( "BakedLightingRender", ["BakedLighting"] ) )
			.toContain( "BakedLighting" );
		expect( () => PartSource( "Nothing", [] ) ).toThrow( "No engine part \"Nothing\"" );
		for ( const part of EngineParts ) {
			expect( EngineModuleEntries.some( entry => entry.Name === part.Module ) )
				.toBe( true );
		}
		const directory = Project( [ { Name: "Starfall", Entry: "Source/StarfallModule.ts" } ] );

		Write( join( directory, "Source", "Starfall.Build.ts" ), "export default {};" );
		const plugin = ProjectPlugin( { Request: directory, Registry: join( sandbox, "r.json" ), Default: "" } ) as unknown as {
			resolveId: ( id: string ) => Promise<string | undefined>;
			load: ( id: string ) => Promise<string | undefined>;
		};
		const id = `${ PartVirtualPrefix }SdfWorker`;

		expect( await plugin.resolveId( id ) ).toBe( `\0${ id }` );
		expect( await plugin.load( `\0${ id }` ) ).toBe( "export const Part = null;\n" );
	} );

	it( "count the plugins a project has on as its startup does", () => {
		const plugin = ( Name: string, EnabledByDefault: boolean, needs: string[] = [] ) => ( {
			FileVersion: 1, Name, FriendlyName: Name, Version: "1.0", Description: "", Category: "", EnabledByDefault,
			Modules: [], // "!Name": a plugin it lists as off
			Plugins: needs.map( ( need ) => ( { Name: need.replace( "!", "" ), Enabled: !need.startsWith( "!" ) } ) ),
		} );
		const installed = [
			plugin( "UI", false ), plugin( "Quasar", false, [ "UI", "!Debug" ] ), plugin( "Stats", true ), plugin( "Debug", true ),
		];
		const project = ParseProject( JSON.stringify( {
			Name: "Starfall",
			Plugins: [ { Name: "Quasar", Enabled: true }, { Name: "Debug", Enabled: false }, { Name: "Missing", Enabled: true } ],
		} ) );

		expect( EnabledPlugins( project, installed ).map( ( p ) => p.Name ) ).toEqual( [ "Stats", "Quasar", "UI" ] );
		expect( EnabledModules( [ "A" ], [ Node( "A", [ "B" ] ), Node( "B", [], [ "A", "C" ] ) ] ) ).toEqual( [ "A", "B", "C" ] );
	} );

	it( "tell the plugins that copy a module's files whether the project has it (asked once)", async () => {
		const directory = Project( [ { Name: "Starfall", Entry: "Source/StarfallModule.ts" } ] );
		const rules = Write( join( directory, "Source", "Starfall.Build.ts" ), "export default { PrivateDependencies: [ \"Physics\" ] };" );
		const options = { Request: directory, Registry: join( sandbox, "r.json" ), Default: "" };
		const physics = ProjectHasModule( options, "Physics", "production" );

		expect( await physics() ).toBe( true );
		Write( rules, "export default {};" );
		expect( await physics() ).toBe( true );
		expect( await ProjectHasModule( options, "Physics", "production" )() ).toBe( false );
		const previous = process.env["CSE_PROJECT"];

		process.env["CSE_PROJECT"] = directory;
		try {
			expect( await ProjectHasModule( { Default: "" }, "Engine", "development" )() ).toBe( true );
		} finally {
			if ( previous === undefined ) {
				delete process.env["CSE_PROJECT"];
			} else {
				process.env["CSE_PROJECT"] = previous;
			}
		}
	} );

	it( "let a project's file import a module's code only when its build has the module", async () => {
		const physics = EngineModuleEntries.find( ( m ) => m.Name === "Physics" )!.Entry;
		const sources = resolve( physics, "../../.." );

		expect( ModuleOfFile( physics ) ).toBe( "Physics" );
		for ( const { Name, Entry } of EngineModuleEntries.slice( 1 ) ) {
			expect( ModuleOfFile( Entry ) ).toBe( Name );
		}
		const nativePhysics = resolve( sources, "../../Modules/Physics/Native" );
		expect( ModuleOfFile( join( nativePhysics, "Bridge.ts" ) ) ).toBe( "Physics" );
		expect( ModuleOfFile( resolve( nativePhysics, "../../PhysicsTools/Bridge.ts" ) ) ).toBeNull();
		expect( ModuleOfFile( `${ join( sources, "Engine", "Components", "Physics", "RigidBody.ts" ).toUpperCase() }?v=1` ) ).toBe( "Physics" );
		expect( ModuleOfFile( join( sources, "Engine", "Services", "SdfService.ts" ) ) ).toBe( "Sdf" );
		expect( ModuleOfFile( join( sources, "Engine", "Services", "PhysicsServiceX.ts" ) ) ).toBeNull();
		expect( ModuleOfFile( join( sources, "Engine", "EngineModule.ts" ) ) ).toBeNull();
		const directory = Project( [ { Name: "Starfall", Entry: "Source/StarfallModule.ts" } ] );
		const rules = Write( join( directory, "Source", "Starfall.Build.ts" ), "export default {};" );
		const importer = join( directory, "Source", "StarfallModule.ts" );
		const Import = async ( id: string, file: string ) => {
			const plugin = ProjectPlugin( { Request: directory, Registry: join( sandbox, "r.json" ), Default: "" } ) as unknown as {
				resolveId: ( this: unknown, id: string, importer?: string ) => Promise<{ id: string; } | null | undefined>;
			};
			const context = {
				resolve: async () => ( file === "" ? null : { id: file } ),
				error: ( message: string ) => {
					throw new Error( message );
				},
			};

			return plugin.resolveId.call( context, id, importer );
		};
		const body = "@cse/core/Engine/Components/Physics/RigidBody";

		await expect( Import( body, physics ) ).rejects.toThrow(
			`${ importer } imports "${ body }", which is the engine's Physics module's, and the project's build has not that module`,
		);
		// the core's, or nothing found: as it is
		expect( await Import( "@cse/core/modules", join( sources, "Engine", "Modules", "ModuleManager.ts" ) ) )
			.toEqual( { id: join( sources, "Engine", "Modules", "ModuleManager.ts" ) } );
		expect( await Import( "nothing", "" ) ).toBeNull();
		Write( rules, "export default { PrivateDependencies: [ \"Physics\" ] };" );
		expect( await Import( body, physics ) ).toEqual( { id: physics } );
	} );

	it( "build C# scripts only with the CSharpScripting module", async () => {
		const directory = Project( [ { Name: "Starfall", Entry: "Source/StarfallModule.ts" } ] );
		const rules = Write( join( directory, "Source", "Starfall.Build.ts" ), "export default {};" );

		Write( join( directory, "Starfall.csproj" ), "<Project />" );
		const resolved = ResolveProject( directory, { Registry: join( sandbox, "r.json" ), Default: "" } );

		await expect( ProjectRules( resolved, [], Web ) ).rejects.toThrow(
			"The project has C# scripts (Starfall.csproj), but none of its modules depends on CSharpScripting",
		);
		Write( rules, "export default { PrivateDependencies: [ \"CSharpScripting\" ] };" );
		expect( ( await ProjectRules( resolved, [], Web ) ).EnabledEngine ).toEqual( [ "Engine", "CSharpScripting", "CSRender" ] );
	} );

	it( "fail the build when wrong", async () => {
		const directory = Project( [ { Name: "Starfall", Entry: "Source/StarfallModule.ts" } ] );

		Write( join( directory, "Source", "Starfall.Build.ts" ), "export default { PublicDependencies: [ \"Nowhere\" ] };" );
		const resolved = ResolveProject( directory, { Registry: join( sandbox, "r.json" ), Default: "" } );

		await expect( ProjectRules( resolved, [], Web ) ).rejects.toThrow(
			"The modules' rules are wrong:\nModule \"Starfall\" depends on \"Nowhere\"",
		);
	} );
} );
