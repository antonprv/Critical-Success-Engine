/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { build, searchForWorkspaceRoot, type Plugin, type UserConfig } from "vite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	EngineModuleEntries,
	ModuleSources,
	PartVirtualPrefix,
	ProjectHasModule,
	ProjectModuleSource,
	ProjectPlugin,
	ProjectRules,
	ProjectVirtualId,
	ResolveProject,
	ScriptCatalogVirtualId,
} from "../BuildTools/ProjectPlugin";
import { RulesTargetOf } from "../BuildTools/ModuleRulesFiles";
import { RegisterProject } from "../BuildTools/Projects";

let sandbox = "";
beforeEach( () => {
	sandbox = mkdtempSync( join( tmpdir(), "cse-project-plugin-" ) );
} );
afterEach( () => rmSync( sandbox, { recursive: true, force: true } ) );

function Write( path: string, text: string ): void {
	mkdirSync( resolve( path, ".." ), { recursive: true } );
	writeFileSync( path, text );
}

it.each(
	["development", "test", "production"].flatMap( ( mode ) => (
		["import", "asset URL"].flatMap( ( access ) => [
			[mode, access, "UIDesigner", "../Modules/Editor/UIDesigner/Source/WinProjectPanel.vue"],
			[mode, access, "ContentBrowser", "../../CSEditor/Modules/ContentBrowser/Source/Folders.ts"],
		] )
	) ),
)(
	"applies the editor boundary in a real Vite %s build using %s for %s",
	async ( mode, access, tool, source ) => {
		const project = join( sandbox, "Boundary" );
		const entry = join( project, "Game.ts" );
		const engine = resolve( import.meta.dirname, ".." );
		const editorFile = resolve( engine, source ).replaceAll( "\\", "/" );
		Write( join( project, "Boundary.cseproject" ), JSON.stringify( {
			FileVersion: 1, Name: "Boundary",
			Modules: [{ Name: "Game", Primary: true, Entry: "Game.ts" }],
		} ) );
		const assetPath = relative( dirname( entry ), editorFile ).replaceAll( "\\", "/" );
		Write( entry, access === "import"
			? `export { default } from ${ JSON.stringify( editorFile + "?raw" ) };`
			: `export default new URL(${ JSON.stringify( assetPath ) }, import.meta.url);` );
		const bundle = ( Target: "Game" | "Editor" ) => build( {
			configFile: false, root: project, mode, logLevel: "silent",
			plugins: [ProjectPlugin( {
				Request: project, Registry: join( sandbox, "registry.json" ),
				Default: "", EngineRoot: engine, Target,
			} )],
			build: { write: false, lib: { entry, formats: ["es"], fileName: "panel" } },
		} );
		await expect( bundle( "Game" ) ).rejects.toThrow( `editor-only ${ tool }` );
		await expect( bundle( "Editor" ) ).resolves.toBeDefined();
		if ( access === "asset URL" ) {
			Write( join( project, "local.txt" ), "game asset" );
			Write( entry, "export default new URL(\"./local.txt\", import.meta.url);" );
			await expect( bundle( "Game" ) ).resolves.toBeDefined();
		}
	},
);

function MakeProject( name: string, withUi = true ): string {
	const directory = join( sandbox, name );
	Write( join( directory, `${ name }.cseproject` ), JSON.stringify( {
		FileVersion: 1, Name: name, Genre: "Collectathon",
		Modules: [
			{
				Name: name,
				Primary: true,
				Dependencies: ["Engine"],
				Entry: `Source/${ name }Module.ts`,
			},
			{
				Name: `${ name }Tools`,
				Type: "Editor",
				LoadingPhase: "None",
				Entry: "Source/Tools.ts",
			},
		],
		Plugins: [{ Name: "UI", Enabled: true }],
	} ) );
	if ( withUi ) {
		Write(
			join( directory, "Content/UI/Ui.manifest.json" ),
			JSON.stringify(
				{
					Documents: [
						{ Id: "Hud", Path: "Hud.ui.json" },
						{
							Id: "Pause",
							Path: "Menus/Pause.ui.json",
							Script: "PauseScript",
						},
					],
				},
			),
		);
		Write( join( directory, "Content/UI/Hud.ui.json" ), "{}" );
	}
	return directory;
}

describe(
	"ResolveProject: which project the engine builds (CSE_PROJECT)",
	() => {
		it(
			"a .cseproject, a project folder, a registered name, or the "
				+ "default",
			() => {
				const directory = MakeProject( "Starfall" );
				const file = join( directory, "Starfall.cseproject" );
				const registry = join( sandbox, "Projects.json" );
				RegisterProject( registry, file );
				const options = { Registry: registry, Default: file };

				for ( const request of [
					file,
					directory,
					"Starfall",
					undefined,
					"",
				] ) {
					const project = ResolveProject( request, options );
					expect(
						[project.File, project.Directory, project.Project.Name],
						String( request ),
					).toEqual( [file, directory, "Starfall"] );
				}
			},
		);

		it( "says why it can't find one", () => {
			const registry = join( sandbox, "Projects.json" );
			mkdirSync( join( sandbox, "Empty" ) );
			const two = MakeProject( "Two" );
			Write( join( two, "Other.cseproject" ), "{}" );
			const options = { Registry: registry, Default: "" };
			expect( () => ResolveProject( "Nowhere", options ) )
				.toThrow(
					"No project \"Nowhere\": not a .cseproject, not a project "
					+ `folder, and not registered in ${ registry }`,
				);
			expect( () => ResolveProject( join( sandbox, "Empty" ), options ) )
				.toThrow( `${ join( sandbox, "Empty" ) } has no .cseproject` );
			expect( () => ResolveProject( two, options ) )
				.toThrow(
					`${ two } has more than one .cseproject: Other.cseproject, `
						+ "Two.cseproject",
				);
		} );
	},
);

describe( "the project's virtual module", () => {
	it( "publishes authored and compiled catalog URLs for discovered maps", () => {
		const directory = MakeProject( "Maps" );
		const project = ResolveProject( directory, { Registry: join( sandbox, "r.json" ), Default: "" } );
		const map = {
			version: 1, id: "arena", name: "Arena",
			description: "Practice", entities: [],
		};
		Write( join( directory, "Content/Maps/Arena.csemap" ), JSON.stringify( map ) );
		const catalog = ( compiled: boolean ) => {
			const source = ProjectModuleSource( project, [], "GameLogic", undefined, compiled );

			const json = source.split( "export const MapAssets = " )[1]!.split( ";\nexport const Graphics" )[0]!;

			return JSON.parse( json ) as unknown;
		};
		const metadata = { id: "arena", name: "Arena", description: "Practice" };

		expect( catalog( false ) ).toEqual( [{
			...metadata, url: expect.stringMatching( /^maps\/[0-9a-f]{64}\.csemap$/ ),
		}] );
		expect( catalog( true ) ).toEqual( [{
			...metadata, url: expect.stringMatching( /^maps\/[0-9a-f]{64}\.csemapbin$/ ),
		}] );
	} );

	it( "lists the configured startup map first in both catalogs", () => {
		const directory = MakeProject( "StartupMap" );
		const project = ResolveProject( directory, { Registry: join( sandbox, "r.json" ), Default: "" } );

		for ( const id of ["arena", "menu"] ) {
			Write( join( directory, `Content/Maps/${ id }.csemap` ), JSON.stringify( {
				version: 1, id, name: id, description: "", entities: [],
			} ) );
		}
		Write( join( directory, "Content/Maps.json" ), JSON.stringify( {
			FileVersion: 1, LoadFirst: "menu",
		} ) );

		for ( const compiled of [false, true] ) {
			const source = ProjectModuleSource( project, [], "GameLogic", undefined, compiled );
			const json = source.split( "export const MapAssets = " )[1]!.split( ";\nexport const Graphics" )[0]!;
			expect( ( JSON.parse( json ) as { id: string; }[] ).map( ( map ) => map.id ) ).toEqual( ["menu", "arena"] );
		}
	} );

	it( "exports validated project graphics and preserves defaults for existing projects", () => {
		const directory = MakeProject( "Graphics" );
		const project = ResolveProject( directory, { Registry: join( sandbox, "r.json" ), Default: "" } );
		expect( ProjectModuleSource( project, [] ) ).toContain( "\"Antialias\": \"fxaa\"" );
		Write( join( directory, "Content/Graphics.json" ), JSON.stringify( { FileVersion: 1, Antialias: "off", Shadows: false, SdfOcclusion: false } ) );
		const source = ProjectModuleSource( project, [] );
		expect( source ).toContain( "\"Antialias\": \"off\"" );
		expect( source ).toContain( "\"SdfOcclusion\": false" );
		Write( join( directory, "Content/Graphics.json" ), "{\"FileVersion\":2}" );
		expect( () => ProjectModuleSource( project, [] ) ).toThrow( "damaged" );
	} );
	it( "loads project Vue components only into the page, never into worker bundles", () => {
		const directory = MakeProject( "Components" ); Write( join( directory,"UIComponents/Local.vue" ),"<template><span/></template>" );
		const project = ResolveProject( directory,{Registry:join( sandbox,"r.json" ),Default:""} );
		expect( ProjectModuleSource( project,[],"Main" ) ).toContain( "\"Local.vue\": async () =>" );
		expect( ProjectModuleSource( project,[],"GameLogic" ) ).toContain( "export const UiComponents = {};" );
		expect( ProjectModuleSource( project,[],"GameLogic" ) ).not.toContain( "Local.vue" );
	} );
	it(
		"exports the descriptor, the project's modules (loaded on demand) and "
			+ "its UI documents (loaded on demand)",
		() => {
			const directory = MakeProject( "Starfall" );
			const source = ProjectModuleSource(
				ResolveProject(
					directory,
					{ Registry: join( sandbox, "r.json" ), Default: "" },
				),
			);
			expect( source ).toContain( "\"Name\": \"Starfall\"" );
			expect( source )
				.toContain(
					"Load: () => "
					+ `import(${ JSON.stringify( join( directory, "Source/StarfallModule.ts" ) ) })`,
				);
			expect( source )
				.toContain(
					"Load: () => "
					+ "Promise.reject(new Error(\"StarfallTools is excluded from this build\"))",
				);
			expect( source ).toContain( "\"Type\": \"Editor\"" );
			expect( source ).toContain( "\"Thread\": \"GameLogic\"" );
			expect( source )
				.toContain(
					"\"Hud.ui.json\": () => "
					+ `import(${ JSON.stringify( `${ join( directory, "Content/UI/Hud.ui.json" ) }?raw` ) })`,
				);
			expect( source )
				.toContain(
					"\"Menus/Pause.ui.json\": () => "
					+ `import(${ JSON.stringify( `${ join( directory, "Content/UI/Menus/Pause.ui.json" ) }?raw` ) })`,
				);
			expect( source ).toContain( "\"Script\": \"PauseScript\"" );
			expect( source )
				.toContain( "export function LoadUiDocument(path)" );
		},
	);

	it( "a project without a UI manifest has no documents", () => {
		const directory = MakeProject( "Bare", false );
		const source = ProjectModuleSource(
			ResolveProject(
				directory,
				{ Registry: join( sandbox, "r.json" ), Default: "" },
			),
		);
		expect( source )
			.toContain(
				"export const UiManifest = {\n  \"FileVersion\": 1,\n  "
					+ "\"Documents\": []\n};",
			);
	} );

	it(
		"the generated module works: modules and documents load; an unknown "
			+ "document says so",
		async () => {
			const directory = MakeProject( "Starfall" );
			const source = ProjectModuleSource(
				ResolveProject(
					directory,
					{ Registry: join( sandbox, "r.json" ), Default: "" },
				),
			)
				.replace(
					// the path as a string literal: on Windows its backslashes are escaped
					/import\(("(?:[^"\\]|\\.)*")\)/g,
					( _all, literal: string ) => (
						`Promise.resolve({ default: ${ literal } })`
					),
				)
				.replaceAll( "export const", "const" )
				.replace(
					"export function LoadUiDocument",
					"function LoadUiDocument",
				);
			const module = new Function(
				`${ source }\nreturn { Project, ProjectModules, UiManifest, `
					+ "LoadUiDocument };",
			)() as {
				ProjectModules: {
					Load: () => Promise<{ default: string; }>;
				}[];
				LoadUiDocument: ( path: string ) => Promise<string>;
			};
			expect( ( await module.ProjectModules[0]!.Load() ).default )
				.toBe( join( directory, "Source/StarfallModule.ts" ) );
			expect( await module.LoadUiDocument( "Hud.ui.json" ) )
				.toBe( `${ join( directory, "Content/UI/Hud.ui.json" ) }?raw` );
			await expect( module.LoadUiDocument( "Missing.ui.json" ) ).rejects
				.toThrow(
					"The project has no UI document file \"Missing.ui.json\"",
				);
		},
	);
} );

describe( "ProjectPlugin", () => {
	it( "classifies editor asset URLs at the Game transform boundary", () => {
		const directory = MakeProject( "Starfall" );
		const entry = join( directory, "Source", "StarfallModule.ts" );
		const plugin = ProjectPlugin( {
			Request: directory, Registry: join( sandbox, "r.json" ), Default: "", Target: "Game",
		} );
		const transform = plugin.transform as (
			this: { error: ( message: string ) => never; }, code: string, id: string,
		) => void;
		const error = vi.fn( ( message: string ): never => {
			throw new Error( message );
		} );
		const run = ( code: string ) => transform.call( { error }, code, entry );
		const editor = resolve( import.meta.dirname, "../../Modules/Editor" );
		const path = relative( dirname( entry ), editor ).replaceAll( "\\", "/" );

		expect( () => run( `export default new URL(${ JSON.stringify( path ) }, import.meta.url);` ) )
			.toThrow( "the editor-only module directory" );
		error.mockClear();
		run( "export default new URL('./local.txt', import.meta.url);" );
		run( "export default new URL('https://example.test/file.txt', import.meta.url);" );
		run( "export default new URL(assetName, import.meta.url);" );
		expect( error ).not.toHaveBeenCalled();
	} );

	it(
		"serves the virtual module and lets Vite read the project's folder",
		async () => {
			const directory = MakeProject( "Starfall" );
			const plugin = ProjectPlugin(
				{
					Request: directory,
					Registry: join( sandbox, "r.json" ),
					Default: "",
				},
			) as Plugin & {
				resolveId: ( id: string ) => Promise<string | undefined>;
				load: ( id: string ) => Promise<string | undefined>;
				config: () => UserConfig;
			};
			expect( plugin.name ).toBe( "cse-project" );
			expect( await plugin.resolveId( ProjectVirtualId ) )
				.toBe( `\0${ ProjectVirtualId }` );
			expect( await plugin.resolveId( "vue" ) ).toBeUndefined();
			expect( await plugin.load( `\0${ ProjectVirtualId }` ) )
				.toContain( "\"Name\": \"Starfall\"" );
			expect( await plugin.load( `\0${ ScriptCatalogVirtualId }` ) )
				.toContain( "Components" );
			expect( await plugin.load( `\0${ PartVirtualPrefix }PhysicsPage` ) )
				.toContain( "Part" );
			expect( await plugin.load( "other" ) ).toBeUndefined();
			// Listing folders turns off Vite's own workspace root: it is listed
			// too, or the engine's own files would be refused.
			expect( plugin.config().server!.fs!.allow )
				.toEqual(
					[directory, searchForWorkspaceRoot( process.cwd() )],
				);
		},
	);

	it(
		"bare imports in the project's files resolve as if written in the "
			+ "engine (the project can live anywhere on disk)",
		async () => {
			const directory = MakeProject( "Starfall" );
			const plugin = ProjectPlugin(
				{
					Request: directory,
					Registry: join( sandbox, "r.json" ),
					Default: "",
					EngineRoot: "/engine",
				},
			) as Plugin & {
				resolveId: (
					this: unknown,
					id: string,
					importer?: string,
				) => Promise<unknown> | string | undefined;
			};
			const calls: unknown[][] = [];
			const context = { resolve: async ( ...args: unknown[] ) => {
				calls.push( args ); return { id: "/engine/resolved.ts" };
			} };
			const fromProject = join( directory, "Source/StarfallModule.ts" );
			expect(
				await plugin.resolveId.call(
					context,
					"@cse/core/modules",
					fromProject,
				),
			).toEqual( { id: "/engine/resolved.ts" } );
			expect( calls )
				.toEqual(
					[
						[
							"@cse/core/modules",
							join( "/engine", "index.html" ),
							{ skipSelf: true },
						],
					],
				);
			// Files resolve from their actual importer, through the same guard.
			expect(
				await plugin.resolveId.call(
					context,
					"./Scenes/Level",
					fromProject,
				),
			).toEqual( { id: "/engine/resolved.ts" } );
			expect(
				await plugin.resolveId.call(
					context,
					"/abs/file.ts",
					fromProject,
				),
			).toEqual( { id: "/engine/resolved.ts" } );
			expect( calls.slice( 1 ) ).toEqual( [
				[ "./Scenes/Level", fromProject, { skipSelf: true } ],
				[ "/abs/file.ts", fromProject, { skipSelf: true } ],
			] );
			await plugin.resolveId.call(
				context, "@cse/core/modules", `${ directory }-copy/Source/x.ts`,
			);
			// the engine's own imports
			expect(
				await plugin.resolveId.call(
					context,
					"@cse/core/modules",
					"/engine/Source/x.ts",
				),
			).toBeUndefined();
			expect(
				await plugin.resolveId.call( context, "@cse/core/modules" ),
			)
				.toBeUndefined();
			expect( calls ).toHaveLength( 3 );
			await expect( plugin.resolveId.call(
				{ resolve: async () => undefined },
				"@cse/core/missing",
				fromProject,
			) ).resolves.toBeUndefined();
			const lightBaker = resolve(
				import.meta.dirname, "../../Modules/Editor/LightBaker/Source/CaptureMapProbe.ts",
			);
			await expect( plugin.resolveId.call(
				{
					resolve: async () => ( { id: lightBaker } ),
					error: ( message: string ) => {
						throw new Error( message );
					},
				},
				lightBaker,
				fromProject,
			) ).rejects.toThrow( "from the editor-only LightBaker" );
			const designer = resolve(
				import.meta.dirname, "../../Modules/Editor/UIDesigner/Source/index.ts",
			);
			await expect( plugin.resolveId.call(
				{
					resolve: async () => ( { id: `${ designer }?raw` } ),
					error: ( message: string ) => {
						throw new Error( message );
					},
				},
				"@cse/ui-designer",
				fromProject,
			) ).rejects.toThrow( "from the editor-only UIDesigner" );
		},
	);

	it(
		"rejects imports from modules excluded from the selected build",
		async () => {
			const directory = MakeProject( "Starfall" );
			const importer = join( directory, "Source/StarfallModule.ts" );
			const plugin = ProjectPlugin( {
				Request: directory,
				Registry: join( sandbox, "r.json" ),
				Default: "",
				Target: "Game",
			} ) as Plugin & {
				resolveId: (
					this: unknown, id: string, importer?: string,
				) => Promise<unknown> | string | undefined;
			};
			const context = {
				resolve: async () => ( {
					id: join( directory, "Source/Tools.ts" ),
				} ),
				error: ( message: string ) => {
					throw new Error( message );
				},
			};
			await expect(
				plugin.resolveId.call( context, "./Tools", importer ),
			).rejects.toThrow( /module "StarfallTools" is excluded from the Game/ );
		},
	);

	it(
		"rejects imports from engine modules not enabled by project rules",
		async () => {
			const directory = MakeProject( "Starfall" );
			const options = {
				Request: directory,
				Registry: join( sandbox, "r.json" ),
				Default: "",
				Target: "Game" as const,
			};
			const project = ResolveProject(
				directory,
				{ Registry: options.Registry, Default: options.Default },
			);
			const target = RulesTargetOf(
				"development", process.env, options.Target,
			);
			const rules = await ProjectRules( project, [], target );
			const disabled = EngineModuleEntries.find( ( entry ) => (
				ModuleSources[entry.Name] !== undefined
				&& !rules.EnabledEngine.includes( entry.Name )
			) );

			if ( !disabled ) {
				throw new Error( "Fixture has no disabled optional engine module" );
			}
			const hasModule = ProjectHasModule(
				options, disabled.Name, "development",
			);
			await expect( hasModule() ).resolves.toBe( false );
			const previousProject = process.env["CSE_PROJECT"];
			process.env["CSE_PROJECT"] = directory;
			try {
				const environmentModule = ProjectHasModule(
					{ Default: "" }, disabled.Name, "development",
				);
				await expect( environmentModule() ).resolves.toBe( false );
			}
			finally {
				if ( previousProject === undefined ) {
					delete process.env["CSE_PROJECT"];
				}
				else {
					process.env["CSE_PROJECT"] = previousProject;
				}
			}

			const importer = join( directory, "Source/StarfallModule.ts" );
			const plugin = ProjectPlugin( options ) as Plugin & {
				resolveId: (
					this: unknown, id: string, importer?: string,
				) => Promise<unknown> | string | undefined;
			};
			const context = {
				resolve: async () => ( { id: disabled.Entry } ),
				error: ( message: string ) => {
					throw new Error( message );
				},
			};
			await expect(
				plugin.resolveId.call(
					context, `./${ disabled.Name }`, importer,
				),
			).rejects.toThrow( new RegExp( disabled.Name ) );
		},
	);

	it(
		"loads the generated script catalog for a GameLogic build",
		async () => {
			const directory = MakeProject( "Starfall" );
			const plugin = ProjectPlugin( {
				Request: directory,
				Registry: join( sandbox, "r.json" ),
				Default: "",
				Target: "Game",
				Thread: "GameLogic",
			} ) as Plugin & {
				load: ( id: string ) => Promise<string | undefined>;
			};
			const source = await plugin.load(
				`\0${ ScriptCatalogVirtualId }`,
			);
			expect( source ).toContain( "Components" );
		},
	);

	it( "takes the project from CSE_PROJECT by default", async () => {
		const directory = MakeProject( "FromEnv" );
		const previous = process.env["CSE_PROJECT"];
		process.env["CSE_PROJECT"] = directory;
		try {
			const plugin = ProjectPlugin(
				{ Default: "" },
			) as Plugin & { load: ( id: string ) => Promise<string>; };
			expect( await plugin.load( `\0${ ProjectVirtualId }` ) )
				.toContain( "\"Name\": \"FromEnv\"" );
		} finally {
			if ( previous === undefined ) {
				delete process.env["CSE_PROJECT"];
			}
			else {
				process.env["CSE_PROJECT"] = previous;
			}
		}
	} );
} );

describe(
	"ProjectPlugin: modules from elsewhere (a project made of templates' "
		+ "modules)",
	() => {
		it(
			"folders in ImportRoots are treated like the project's own: "
				+ "readable "
			+ "by the dev server, bare imports resolved by the engine",
			async () => {
				const directory = MakeProject( "Starfall" );
				const templates = join( sandbox, "Templates" );
				const plugin = ProjectPlugin(
					{
						Request: directory,
						Registry: join( sandbox, "r.json" ),
						Default: "",
						EngineRoot: "/engine",
						ImportRoots: [templates],
					},
				) as Plugin & {
					resolveId: (
						this: unknown,
						id: string,
						importer?: string,
					) => Promise<unknown> | string | undefined;
					config: () => UserConfig;
				};
				expect( plugin.config().server!.fs!.allow )
					.toEqual(
						[
							directory,
							templates,
							searchForWorkspaceRoot( process.cwd() ),
						],
					);
				const context = {
					resolve: async () => ( { id: "/engine/x.ts" } ),
				};
				expect(
					await plugin.resolveId.call(
						context,
						"@cse/core/modules",
						join( templates, "CoinHunt/Source/Module.ts" ),
					),
				).toEqual( { id: "/engine/x.ts" } );
				expect(
					await plugin.resolveId.call(
						context,
						"@cse/core/modules",
						join( sandbox, "Elsewhere/Module.ts" ),
					),
				).toBeUndefined();
			},
		);
	},
);

describe(
	"ProjectPlugin: installed engine plugins (as Unreal finds .uplugin files)",
	() => {
		it(
			"every <folder>/<Plugin>/*.cseplugin in PluginsDirectories is "
			+ "installed; its modules load from its folder",
			() => {
				const directory = MakeProject( "Starfall" );
				const engine = join( sandbox, "Modules", "Engine" );
				Write(
					join( engine, "UI", "UI.cseplugin" ),
					JSON.stringify(
						{
							Name: "UI",
							Modules: [
								{
									Name: "UIHost",
									Thread: "Main",
									Entry: "Source/Host.ts",
								},
							],
						},
					),
				);
				Write(
					join( engine, "Audio", "Audio.cseplugin" ),
					JSON.stringify(
						{ Name: "Audio", EnabledByDefault: true, Modules: [] },
					),
				);
				mkdirSync( join( engine, "NotAPlugin" ), { recursive: true } );
				writeFileSync( join( engine, "README.md" ), "#" );
				const source = ProjectModuleSource(
					ResolveProject(
						directory,
						{ Registry: join( sandbox, "r.json" ), Default: "" },
					),
					[engine, join( sandbox, "missing" )],
				);
				expect( source )
					.toContain( "export const InstalledPlugins = [" );
				expect( source ).toContain( "\"Name\": \"Audio\"" );
				expect( source ).toContain( "\"FriendlyName\": \"UI\"" );
				expect( source )
					.toContain(
						"Load: () => "
					+ `import(${ JSON.stringify( join( engine, "UI", "Source/Host.ts" ) ) })`,
					);
				const installed = source.slice(
					source.indexOf( "export const InstalledPlugins" ),
				);
				// by folder name
				expect( installed.indexOf( "\"Name\": \"Audio\"" ) )
					.toBeLessThan( installed.indexOf( "\"Name\": \"UI\"" ) );
				expect(
					ProjectModuleSource(
						ResolveProject(
							directory,
							{
								Registry: join( sandbox, "r.json" ),
								Default: "",
							},
						),
					),
				).toContain( "export const InstalledPlugins = [];" );
			},
		);

		it(
			"rejects imports from installed plugins that are not enabled",
			async () => {
				const directory = MakeProject( "Starfall" );
				const engine = join( sandbox, "Modules", "Engine" );
				const pluginFolder = join( engine, "Disabled" );
				Write(
					join( pluginFolder, "Disabled.cseplugin" ),
					JSON.stringify( {
						Name: "Disabled",
						Modules: [
							{
								Name: "DisabledModule",
								Entry: "Source/Disabled.ts",
							},
						],
					} ),
				);
				const importer = join( directory, "Source/StarfallModule.ts" );
				const plugin = ProjectPlugin( {
					Request: directory,
					Registry: join( sandbox, "r.json" ),
					Default: "",
					PluginsDirectories: [engine],
					Target: "Game",
				} ) as Plugin & {
					resolveId: (
						this: unknown, id: string, importer?: string,
					) => Promise<unknown> | string | undefined;
				};
				let resolvedId = join(
					pluginFolder, "Source/Disabled.ts",
				);
				const context = {
					resolve: async () => ( { id: resolvedId } ),
					error: ( message: string ) => {
						throw new Error( message );
					},
				};
				await expect(
					plugin.resolveId.call( context, "./Disabled", importer ),
				).rejects.toThrow( /disabled plugin "Disabled"/ );
				resolvedId = join( sandbox, "Outside.ts" );
				await expect(
					plugin.resolveId.call( context, "./README", importer ),
				).resolves.toEqual( { id: resolvedId } );
				const installedImporter = join(
					pluginFolder, "Source/Disabled.ts",
				);
				resolvedId = join( engine, "Shared.ts" );
				await expect(
					plugin.resolveId.call(
						context, "@cse/core/modules", installedImporter,
					),
				).resolves.toEqual( { id: resolvedId } );
			},
		);

		it(
			"the plugin passes its PluginsDirectories on, and lets Vite read "
				+ "them",
			async () => {
				const directory = MakeProject( "Starfall" );
				const engine = join( sandbox, "Engine" );
				mkdirSync( engine );
				const plugin = ProjectPlugin(
					{
						Request: directory,
						Registry: join( sandbox, "r.json" ),
						Default: "",
						PluginsDirectories: [engine],
					},
				) as Plugin
			& {
				load: ( id: string ) => Promise<string>;
				config: () => UserConfig;
			};
				expect( await plugin.load( `\0${ ProjectVirtualId }` ) )
					.toContain( "export const InstalledPlugins = [];" );
				expect( plugin.config().server!.fs!.allow ).toContain( engine );
			},
		);
	},
);

describe( "ProjectPlugin: one build per thread", () => {
	it(
		"with a Thread, modules of other threads are described but not "
			+ "imported (the worker's bundle never pulls in the page's code)",
		async () => {
			const directory = MakeProject( "Starfall" );
			const engine = join( sandbox, "Engine" );
			Write(
				join( engine, "UI", "UI.cseplugin" ),
				JSON.stringify(
					{
						Name: "UI",
						Modules: [
							{
								Name: "UIHost",
								Thread: "Main",
								Entry: "Source/Host.ts",
							},
							{ Name: "UIGame", Entry: "Source/Game.ts" },
						],
					},
				),
			);
			const resolved = ResolveProject(
				directory,
				{ Registry: join( sandbox, "r.json" ), Default: "" },
			);
			const worker = ProjectModuleSource(
				resolved,
				[engine],
				"GameLogic",
			);
			expect( worker ).not.toContain( "Source/Host.ts" );
			expect( worker )
				.toContain(
					JSON.stringify( join( engine, "UI", "Source/Game.ts" ) ),
				);
			expect( worker )
				.toContain(
					"Load: () => Promise.reject(new Error(\"UIHost runs on the "
					+ "Main thread\"))",
				);
			const page = ProjectModuleSource( resolved, [engine], "Main" );
			expect( page )
				.toContain(
					JSON.stringify( join( engine, "UI", "Source/Host.ts" ) ),
				);
			// the game's module is GameLogic's: not imported
			expect( page ).not
				.toContain(
					JSON.stringify(
						join( directory, "Source/StarfallModule.ts" ),
					),
				);
			const plugin = ProjectPlugin(
				{
					Request: directory,
					Registry: join( sandbox, "r.json" ),
					Default: "",
					PluginsDirectories: [engine],
					Thread: "Main",
				},
			) as Plugin & { load: ( id: string ) => Promise<string>; };
			expect( await plugin.load( `\0${ ProjectVirtualId }` ) ).not
				.toContain( "Source/Game.ts" );
			const rejected = await ( new Function(
				`return ${ "() => Promise.reject(new Error(\"UIHost runs on the Main thread\"))" }`,
			)() as () => Promise<unknown> )()
				.catch( ( e: Error ) => e.message );
			expect( rejected ).toBe( "UIHost runs on the Main thread" );
		},
	);

	it( "the dev server ignores the Thread: workers share the page's pipeline there; a build filters", async () => {
		const directory = MakeProject( "Starfall" );
		const engine = join( sandbox, "Engine" );
		Write( join( engine, "UI", "UI.cseplugin" ), JSON.stringify( { Name: "UI", Modules: [{ Name: "UIHost", Thread: "Main", Entry: "Source/Host.ts" }, { Name: "UIGame", Entry: "Source/Game.ts" }] } ) );
		const plugin = ProjectPlugin( { Request: directory, Registry: join( sandbox, "r.json" ), Default: "", PluginsDirectories: [engine], Thread: "Main" } ) as Plugin & {
			load: ( id: string ) => Promise<string>;
			configResolved: ( config: { command: string; mode: string; } ) => void;
		};
		const game = JSON.stringify( join( engine, "UI", "Source/Game.ts" ) );

		plugin.configResolved( { command: "build", mode: "production" } );
		expect( await plugin.load( `\0${ ProjectVirtualId }` ) ).not.toContain( game );
		plugin.configResolved( { command: "serve", mode: "development" } );
		expect( await plugin.load( `\0${ ProjectVirtualId }` ) ).toContain( game );
	} );
} );

describe( "ProjectPlugin: the project's input manifests", () => {
	const manifest = ( name: string ) => JSON.stringify(
		{
			Name: name,
			ActionMaps: [
				{
					Name: "OnFoot",
					Actions: [
						{
							Name: "Jump",
							Default: {
								Keyboard: ["Space", ""],
								Gamepad: "Pad:A",
							},
						},
					],
				},
			],
		},
	);

	it(
		"are read at build time and handed to the engine by Id, with the "
			+ "default",
		() => {
			const directory = MakeProject( "Starfall" );
			const file = join( directory, "Starfall.cseproject" );
			const project = JSON.parse( readFileSync( file, "utf8" ) );
			project.Input = {
				Manifests: [
					{ Id: "Walk", Path: "Content/Input/Walk.input.json" },
					{ Id: "Drive", Path: "Content/Input/Drive.input.json" },
				],
				Default: "Drive",
			};
			writeFileSync( file, JSON.stringify( project ) );
			Write(
				join( directory, "Content/Input/Walk.input.json" ),
				manifest( "Walk" ),
			);
			Write(
				join( directory, "Content/Input/Drive.input.json" ),
				manifest( "Drive" ),
			);
			const source = ProjectModuleSource(
				ResolveProject(
					directory,
					{ Registry: join( sandbox, "r.json" ), Default: "" },
				),
			);
			expect( source )
				.toContain( "export const DefaultInputManifest = \"Drive\";" );
			const module = new Function(
				`${ source.replaceAll( "export const", "const" ).replace( /export function[\s\S]*$/, "" ) }\nreturn InputManifests;`,
			)() as Record<string, { Name: string; DefaultMap: string; }>;
			expect( Object.keys( module ) ).toEqual( ["Walk", "Drive"] );
			expect( [module["Drive"]!.Name, module["Drive"]!.DefaultMap] )
				.toEqual( ["Drive", "OnFoot"] );
		},
	);

	it(
		"a broken one fails the build, naming it and its file; none at all is "
			+ "fine",
		() => {
			const directory = MakeProject( "Starfall" );
			const file = join( directory, "Starfall.cseproject" );
			const project = JSON.parse( readFileSync( file, "utf8" ) );
			project.Input = {
				Manifests: [
					{ Id: "Walk", Path: "Content/Input/Walk.input.json" },
				],
			};
			writeFileSync( file, JSON.stringify( project ) );
			Write( join( directory, "Content/Input/Walk.input.json" ), "{" );
			expect(
				() => ProjectModuleSource(
					ResolveProject(
						directory,
						{ Registry: join( sandbox, "r.json" ), Default: "" },
					),
				),
			)
				.toThrow(
					"Input manifest \"Walk\" "
					+ `(${ join( directory, "Content/Input/Walk.input.json" ) }): Not an input manifest: not JSON`,
				);
			const bare = MakeProject( "Bare" );
			const source = ProjectModuleSource(
				ResolveProject(
					bare,
					{ Registry: join( sandbox, "r.json" ), Default: "" },
				),
			);
			expect( source ).toContain( "export const InputManifests = {};" );
			expect( source )
				.toContain( "export const DefaultInputManifest = \"\";" );
		},
	);
} );

describe(
	"ProjectPlugin: the project's data assets (.csedata) sit next to the game, "
		+ "editable without a rebuild",
	() => {
		function WithData(): string {
			const directory = MakeProject( "Starfall" );
			const file = join( directory, "Starfall.cseproject" );
			const project = JSON.parse( readFileSync( file, "utf8" ) );
			project.Data = [
				{ Id: "Rules", Path: "Content/Data/Rules.csedata" },
			];
			writeFileSync( file, JSON.stringify( project ) );
			Write(
				join( directory, "Content/Data/Rules.csedata" ),
				JSON.stringify(
					{
						FileVersion: 1,
						Type: "Rules",
						Values: { TimeLimit: 45 },
					},
				),
			);
			return directory;
		}

		it( "the engine gets their addresses by Id (data/<Id>.csedata)", () => {
			const source = ProjectModuleSource(
				ResolveProject(
					WithData(),
					{ Registry: join( sandbox, "r.json" ), Default: "" },
				),
			);
			expect( source )
				.toContain(
					"export const DataAssetUrls = {\n  \"Rules\": "
					+ "\"data/Rules.csedata\"\n};",
				);
			expect(
				ProjectModuleSource(
					ResolveProject(
						MakeProject( "Bare" ),
						{ Registry: join( sandbox, "r.json" ), Default: "" },
					),
				),
			).toContain( "export const DataAssetUrls = {};" );
		} );

		it(
			"the build copies them as they are (not into the code); a file "
				+ "that "
			+ "isn't JSON fails the build, naming it",
			async () => {
				const directory = WithData();
				const plugin = ProjectPlugin(
					{
						Request: directory,
						Registry: join( sandbox, "r.json" ),
						Default: "",
					},
				) as Plugin & { generateBundle: ( this: unknown ) => Promise<void>; };
				const emitted: unknown[] = [];
				await plugin.generateBundle.call(
					{ emitFile: ( file: unknown ) => emitted.push( file ) },
				);
				expect( emitted )
					.toEqual(
						[
							{
								type: "asset",
								fileName: "data/Rules.csedata",
								source: readFileSync(
									join(
										directory,
										"Content/Data/Rules.csedata",
									),
									"utf8",
								),
							},
						],
					);
				writeFileSync(
					join( directory, "Content/Data/Rules.csedata" ),
					"{ oops",
				);
				await expect(
					plugin.generateBundle.call(
						{ emitFile: () => undefined },
					),
				)
					.rejects.toThrow(
						"Data asset \"Rules\" "
					+ `(${ join( directory, "Content/Data/Rules.csedata" ) }) `
					+ "is "
					+ "not JSON",
					);
			},
		);

		it(
			"the dev server reads them from the project at every request (an "
				+ "edit "
			+ "shows on reload); other requests pass on",
			() => {
				const directory = WithData();
				const plugin = ProjectPlugin(
					{
						Request: directory,
						Registry: join( sandbox, "r.json" ),
						Default: "",
					},
				) as Plugin & {
					configureServer: (
						server: {
							middlewares: {
								use: (
									handler: (
										req: { url?: string; },
										res: unknown,
										next: () => void,
									) => void,
								) => void;
							};
						},
					) => void;
				};
				let handler: ( (
					req: { url?: string; },
					res: unknown,
					next: () => void,
				) => void ) | undefined;
				plugin.configureServer( { middlewares: { use: ( h ) => {
					handler = h;
				} } } );
				const respond = ( url: string ) => {
					const res = {
						headers: {} as Record<string, string>,
						body: "",
						setHeader( name: string, value: string ) {
							this.headers[name] = value;
						},
						end( body: string ) {
							this.body = body;
						},
					};
					const next = vi.fn();
					handler!( { url }, res, next );
					return { res, next };
				};
				writeFileSync(
					join( directory, "Content/Data/Rules.csedata" ),
					JSON.stringify(
						{ Type: "Rules", Values: { TimeLimit: 30 } },
					),
				);
				const { res } = respond( "/data/Rules.csedata?t=1" );
				expect(
					[
						JSON.parse( res.body ).Values.TimeLimit,
						res.headers["Content-Type"],
					],
				).toEqual( [30, "application/json"] );
				expect( respond( "/data/Other.csedata" ).next )
					.toHaveBeenCalled();
				expect( respond( "/index.html" ).next ).toHaveBeenCalled();
				expect( respond( undefined as never ).next ).toHaveBeenCalled();
			},
		);
	},
);
