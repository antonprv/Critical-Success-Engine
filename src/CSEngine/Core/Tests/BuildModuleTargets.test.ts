// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { build } from "vite";
import {
	EngineModuleEntries, ProjectPlugin, ProjectRules, ProjectVirtualId,
	ResolveProject,
} from "../BuildTools/ProjectPlugin";
import { RulesTargetOf } from "../BuildTools/ModuleRulesFiles";

describe( "target-specific generated imports", () => {
	for ( const mode of [ "development", "test", "production" ] ) {
		for ( const target of [ "Game", "Editor" ] as const ) {
			it(
				`${ target } / ${ mode } only references compatible entries`,
				async () => {
					const directory = mkdtempSync(
						join( tmpdir(), "cse-targets-" ),
					);

					try {
						const modules = [
							"Runtime",
							"Developer",
							"Editor",
						].map(
							( type ) => ( {
								Name: `Test${ type }`, Type: type,
								Entry: `${ type }.ts`,
							} ),
						);
						writeFileSync(
							join( directory, "Test.cseproject" ),
							JSON.stringify( {
								Name: "Test", Modules: modules,
							} ),
						);
						// Entries deliberately do not exist: excluded imports
						// must not be resolved by the bundler, even when the
						// tools are not installed.
						const plugin = ProjectPlugin(
							{ Default: directory, Target: target },
						) as unknown as {
							configResolved(
								config: { command: string; mode: string; }
							): void;
							load( id: string ): Promise<string>;
						};
						plugin.configResolved( { command: "build", mode } );
						const source = await plugin.load(
							`\0${ ProjectVirtualId }`,
						);

						for ( const module of modules ) {
							const allowed = module.Type === "Runtime"
						|| target === "Editor"
							|| ( module.Type === "Developer"
								&& mode === "development" );
							const entry = `import(${ JSON.stringify(
								join( directory, module.Entry ),
							) })`;
							expect( source.includes( entry ), module.Type )
								.toBe( allowed );
						}
					} finally {
						rmSync( directory, { recursive: true, force: true } );
					}
				},
			);
		}
	}
} );

describe( "build dependency boundaries", () => {
	let directory = "";
	const Put = ( path: string, text: string ): void => {
		const file = join( directory, path );
		mkdirSync( dirname( file ), { recursive: true } );
		writeFileSync( file, text );
	};
	const Resolved = () => ResolveProject( directory, {
		Default: directory, Registry: join( directory, "Registry.json" ),
	} );
	beforeEach( () => {
		directory = mkdtempSync( join( tmpdir(), "cse-exclusion-" ) );
	} );
	afterEach( () => rmSync( directory, { recursive: true, force: true } ) );
	const physics = EngineModuleEntries.find(
		( entry ) => entry.Name === "Physics",
	)!.Entry;
	const FileId = ( path: string ): string => path.replaceAll( "\\", "/" );
	const Bundle = async (
		target: "Game" | "Editor" = "Game",
		mode = "production",
	) => build( {
		configFile: false, root: directory, mode, logLevel: "silent",
		plugins: [
			ProjectPlugin( { Default: directory, Target: target,
				PluginsDirectories: [ join( directory, "Plugins" ) ] } ),
			{
				name: "direct-import-fixtures",
				resolveId: ( id ) => id === "@fixture/physics"
					? FileId( physics )
					: id === "@fixture/off"
						? FileId( join( directory, "Plugins/Off/Source.ts" ) )
						: undefined,
				load: ( id ) => FileId( id ) === FileId( physics )
					? "export const Marker = \"PHYSICS_IMPORT_PAYLOAD\";"
					: undefined,
			},
		],
		build: { write: false, minify: false,
			lib: {
				entry: join( directory, "Main.ts" ),
				formats: [ "es" ],
				fileName: "fixture",
			} },
	} );
	const ProjectWith = ( plugins: object[] = [] ): void => Put(
		"Test.cseproject",
		JSON.stringify( {
			Name: "Test", Modules: [ { Name: "Game", Entry: "Main.ts" } ],
			Plugins: plugins,
		} ),
	);

	it( "admits MapCompiler imports only in an Editor target", async () => {
		ProjectWith();
		const compiler = FileId( join(
			import.meta.dirname,
			"../../Modules/Editor/MapCompiler/Source/CompileMap.ts",
		) );
		Put( "Main.ts", `export { CompileMap } from ${ JSON.stringify( compiler ) };` );
		await expect( Bundle() ).rejects.toThrow( "editor-only MapCompiler" );
		expect( JSON.stringify( await Bundle( "Editor" ) ) ).toContain( "CompileMap" );
	} );

	it( "requires Navigation selection for provider queries", async () => {
		ProjectWith();
		const navigation = EngineModuleEntries.find(
			( entry ) => entry.Name === "Navigation",
		)!;
		const moduleId = JSON.stringify(
			FileId( join( dirname( navigation.Entry ), "Index.ts" ) ),
		);
		Put( "Main.ts", `export { NavigationQuery } from ${ moduleId };` );
		await expect( Bundle() ).rejects.toThrow(
			"which is the engine's Navigation module's",
		);
		Put( "Game.Build.ts",
			"export default { PrivateDependencies: [\"Navigation\"] };" );
		expect( JSON.stringify( await Bundle() ) )
			.toContain( "NavigationQuery" );
	} );

	it( "requires AIFacts for direct imports from its package", async () => {
		ProjectWith();
		const facts = EngineModuleEntries.find(
			( entry ) => entry.Name === "AIFacts",
		)!;
		const source = FileId( join( dirname( facts.Entry ), "Index.ts" ) );
		const moduleId = JSON.stringify( source );
		Put( "Main.ts", `export { AgentFacts } from ${ moduleId };` );
		await expect( Bundle() ).rejects.toThrow(
			"which is the engine's AIFacts module's",
		);
		Put( "Game.Build.ts",
			"export default { PrivateDependencies: [\"AIFacts\"] };" );
		expect( JSON.stringify( await Bundle() ) ).toContain( "AgentFacts" );
	} );

	it( "requires WorldRuntime and resolves WorldData", async () => {
		ProjectWith();
		const runtime = EngineModuleEntries.find(
			( entry ) => entry.Name === "WorldRuntime",
		)!;
		const runtimeSource = FileId(
			join( dirname( runtime.Entry ), "Index.ts" ),
		);
		Put( "Main.ts", `export { WorldRuntime } from ${ JSON.stringify(
			runtimeSource,
		) };` );
		await expect( Bundle() ).rejects.toThrow(
			"which is the engine's WorldRuntime module's",
		);

		Put(
			"Game.Build.ts",
			"export default { PrivateDependencies: [\"WorldRuntime\"] };",
		);
		const rules = await ProjectRules(
			Resolved(), [], RulesTargetOf( "production" ),
		);
		expect( rules.EnabledEngine ).toEqual( [
			"Engine", "CSRender", "WorldData", "WorldRuntime",
		] );
		const built = await Bundle();
		const outputs = Array.isArray( built ) ? built : [ built ];
		const modules = outputs.flatMap( ( output ) => (
			"output" in output ? output.output.flatMap( ( item ) => (
				item.type === "chunk" ? item.moduleIds.map( FileId ) : []
			) ) : []
		) );
		expect( modules ).toContain( runtimeSource );
	} );

	for ( const style of [ "bare", "relative", "absolute" ] ) {
		it(
			`guards ${ style } engine imports and permits explicit enablement`,
			async () => {
				ProjectWith();
				const path = style === "bare" ? "@fixture/physics"
					: style === "relative"
						? FileId( relative( directory, physics ) )
						: FileId( physics );
				Put(
					"Main.ts",
					`export { Marker } from ${ JSON.stringify( path ) };`,
				);
				await expect( Bundle() ).rejects
					.toThrow( "build has not that module" );
				Put(
					"Game.Build.ts",
					"export default { PrivateDependencies: [\"Physics\"] };",
				);
				expect( JSON.stringify( await Bundle() ) )
					.toContain( "PHYSICS_IMPORT_PAYLOAD" );
			},
		);

		it(
			`guards ${ style } disabled plugin imports and permits explicit `
				+ "enablement",
			async () => {
				ProjectWith( [ { Name: "Off", Enabled: false } ] );
				Put( "Plugins/Off/Off.cseplugin", JSON.stringify( {
					Name: "Off",
					Modules: [ { Name: "OffModule", Entry: "Source.ts" } ],
				} ) );
				Put(
					"Plugins/Off/Source.ts",
					"export const Marker = \"PLUGIN_IMPORT_PAYLOAD\";",
				);
				const path = style === "bare" ? "@fixture/off"
					: style === "relative" ? "./Plugins/Off/Source.ts"
						: FileId( join( directory, "Plugins/Off/Source.ts" ) );
				Put(
					"Main.ts",
					`export { Marker } from ${ JSON.stringify( path ) };`,
				);
				await expect( Bundle() ).rejects
					.toThrow( "disabled plugin \"Off\"" );
				ProjectWith( [ { Name: "Off", Enabled: true } ] );
				expect( JSON.stringify( await Bundle() ) )
					.toContain( "PLUGIN_IMPORT_PAYLOAD" );
			},
		);
	}

	for ( const type of [ "Editor", "Developer" ] ) {
		it( `refuses a direct ${ type } entry in Game/Prod`, async () => {
			Put( "Test.cseproject", JSON.stringify( {
				Name: "Test", Modules: [ { Name: "Game", Entry: "Main.ts" },
					{ Name: "Tools", Type: type, Entry: "Tools.ts" } ],
			} ) );
			Put( "Main.ts", "export { Marker } from \"./Tools.ts\";" );
			Put( "Tools.ts", "export const Marker = \"TOOLS_PAYLOAD\";" );
			await expect( Bundle() ).rejects
				.toThrow( "excluded from the Game/Prod" );
			expect( JSON.stringify( await Bundle( "Editor" ) ) )
				.toContain( "TOOLS_PAYLOAD" );
		} );
	}

	it( "checks imports originating inside enabled plugins too", async () => {
		ProjectWith( [ { Name: "On", Enabled: true } ] );
		Put( "Plugins/On/On.cseplugin", JSON.stringify( {
			Name: "On", Modules: [ { Name: "OnModule", Entry: "Source.ts" } ],
		} ) );
		Put( "Plugins/Off/Off.cseplugin", JSON.stringify( {
			Name: "Off", Modules: [ { Name: "OffModule", Entry: "Source.ts" } ],
		} ) );
		Put(
			"Plugins/Off/Source.ts",
			"export const Marker = \"TRANSITIVE_PAYLOAD\";",
		);
		Put(
			"Plugins/On/Source.ts",
			"export { Marker } from \"../Off/Source.ts\";",
		);
		Put( "Main.ts", "export { Marker } from \"./Plugins/On/Source.ts\";" );
		await expect( Bundle() ).rejects.toThrow( "disabled plugin \"Off\"" );
		ProjectWith(
			[ { Name: "On", Enabled: true }, { Name: "Off", Enabled: true } ],
		);
		expect( JSON.stringify( await Bundle() ) )
			.toContain( "TRANSITIVE_PAYLOAD" );
	} );

	it(
		"excluded tools do not evaluate rules or enable their engine packages",
		async () => {
			Put( "Test.cseproject", JSON.stringify( {
				Name: "Test", Modules: [
					{ Name: "Game", Entry: "Game.ts" },
					{ Name: "Tools", Type: "Editor", Entry: "Tools.ts" },
					{ Name: "Debug", Type: "Developer", Entry: "Debug.ts",
						Dependencies: [ "Physics" ] },
				],
			} ) );
			Put(
				"Tools.Build.ts",
				"throw new Error('tools rules evaluated');",
			);
			const game = await ProjectRules(
				Resolved(), [], RulesTargetOf( "production" ),
			);
			expect( game.EnabledEngine ).toEqual( [ "Engine", "CSRender" ] );
			expect( game.Project.has( "Tools" ) ).toBe( false );
			const dev = await ProjectRules(
				Resolved(), [], RulesTargetOf( "development" ),
			);
			expect( dev.EnabledEngine ).toContain( "Physics" );
			await expect( ProjectRules(
				Resolved(), [], RulesTargetOf( "production", {}, "Editor" ),
			) ).rejects.toThrow( "tools rules evaluated" );
			Put(
				"Tools.Build.ts",
				"export default { PrivateDependencies: ['Audio'] };",
			);
			const editor = await ProjectRules(
				Resolved(), [], RulesTargetOf( "production", {}, "Editor" ),
			);
			expect( editor.EnabledEngine ).toEqual(
				[ "Engine", "Physics", "Audio", "CSRender" ],
			);
		},
	);

	it(
		"disabled plugin rules stay unread; enabled transitive plugins "
			+ "contribute roots",
		async () => {
			Put( "Test.cseproject", JSON.stringify( {
				Name: "Test", Plugins: [
					{ Name: "Off", Enabled: false },
					{ Name: "On", Enabled: true },
				],
			} ) );
			Put( "Plugins/Off/Off.cseplugin", JSON.stringify( {
				Name: "Off", EnabledByDefault: true,
				Modules: [ { Name: "OffModule", Entry: "Off.ts" } ],
			} ) );
			Put(
				"Plugins/Off/OffModule.Build.ts",
				"throw new Error('disabled rules');",
			);
			Put( "Plugins/On/On.cseplugin", JSON.stringify( {
				Name: "On", Plugins: [ { Name: "Required", Enabled: true } ],
				Modules: [ { Name: "OnModule", Entry: "On.ts",
					Dependencies: [ "Audio" ] },
				{ Name: "OnTools", Type: "Editor", Entry: "Tools.ts",
					Dependencies: [ "Sdf" ] } ],
			} ) );
			Put( "Plugins/Required/Required.cseplugin", JSON.stringify( {
				Name: "Required",
				Modules: [ { Name: "Needed", Entry: "Needed.ts",
					Dependencies: [ "Physics" ] } ],
			} ) );
			const rules = await ProjectRules(
				Resolved(), [ join( directory, "Plugins" ) ],
				RulesTargetOf( "production" ),
			);
			expect( rules.EnabledEngine ).toEqual(
				[ "Engine", "Physics", "Audio", "CSRender" ],
			);
			expect( rules.Plugins.has( "Off/OffModule" ) ).toBe( false );
			expect( rules.Plugins.has( "Required/Needed" ) ).toBe( true );
			Put( "Test.cseproject", JSON.stringify( {
				Name: "Test", Plugins: [ { Name: "Off", Enabled: false } ],
				Modules: [ { Name: "Game", Entry: "Game.ts",
					Dependencies: [ "OffModule" ] } ],
			} ) );
			await expect( ProjectRules(
				Resolved(), [ join( directory, "Plugins" ) ],
				RulesTargetOf( "production" ),
			) ).rejects.toThrow( "Module \"Game\" depends on \"OffModule\"" );
		},
	);

	it(
		"an active dependency cannot revive a module excluded by target",
		async () => {
			Put( "Test.cseproject", JSON.stringify( {
				Name: "Test", Modules: [
					{
						Name: "Game",
						Entry: "Game.ts",
						Dependencies: [ "Tools" ],
					},
					{ Name: "Tools", Type: "Editor", Entry: "Tools.ts" },
				],
			} ) );
			await expect( ProjectRules(
				Resolved(), [], RulesTargetOf( "production" ),
			) ).rejects.toThrow( "Module \"Game\" depends on \"Tools\"" );
		},
	);

	it(
		"Vite bundles enabled entries with missing excluded entries and no "
			+ "disabled payload",
		async () => {
			Put( "Test.cseproject", JSON.stringify( {
				Name: "Test", Plugins: [ { Name: "Off", Enabled: false },
					{ Name: "On", Enabled: true } ],
				Modules: [
					{ Name: "Tools", Type: "Editor", Entry: "Missing.ts" },
				],
			} ) );
			Put( "Plugins/Off/Off.cseplugin", JSON.stringify( {
				Name: "Off", EnabledByDefault: true,
				Modules: [ { Name: "Disabled", Entry: "Off.ts" } ],
			} ) );
			Put(
				"Plugins/Off/Off.ts",
				"import \"./Missing.ts\"; export const value = "
				+ "\"DISABLED_PLUGIN_PAYLOAD\";",
			);
			Put( "Plugins/On/On.cseplugin", JSON.stringify( {
				Name: "On", Modules: [ { Name: "Enabled", Entry: "On.ts" } ],
			} ) );
			Put(
				"Plugins/On/On.ts",
				"export const value = \"ENABLED_PLUGIN_PAYLOAD\";",
			);
			Put( "Main.ts", `export * from "${ ProjectVirtualId }";` );
			const result = await build( {
				configFile: false, root: directory, logLevel: "silent",
				plugins: [
					ProjectPlugin(
						{
							Default: directory,
							PluginsDirectories: [
								join( directory, "Plugins" ),
							],
						},
					),
					{
						name: "fixture-engine-entries",
						resolveId: ( id ) => EngineModuleEntries.some(
							( entry ) => entry.Entry === id,
						) ? `\0fixture:${ id }` : undefined,
						load: ( id ) => id.startsWith( "\0fixture:" )
							? "export default {};" : undefined,
					},
				],
				build: {
					write: false,
					minify: false,
					lib: {
						entry: join( directory, "Main.ts" ),
						formats: [ "es" ],
					},
				},
			} );
			const builds = Array.isArray( result ) ? result : [ result ];
			const code = builds.flatMap( ( output ) => {
				if ( !( "output" in output ) ) {
					throw new Error( "Expected an in-memory bundle" );
				}
				return output.output.map( ( item ) => (
					item.type === "chunk" ? item.code : ""
				) );
			} ).join( "\n" );
			expect( code ).toContain( "ENABLED_PLUGIN_PAYLOAD" );
			expect( code ).not.toContain( "DISABLED_PLUGIN_PAYLOAD" );
		// Deliberately a generated-module fixture, not a full game/WASM gate.
		},
	);
} );
