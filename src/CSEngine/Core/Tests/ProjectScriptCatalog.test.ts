// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { build, createServer } from "vite";
import { ProjectPlugin } from "../BuildTools/ProjectPlugin";
import { afterEach, beforeEach, expect, it } from "vitest";
import { InstalledPluginsIn } from "../BuildTools/InstalledPlugins";
import { RulesTargetOf } from "../BuildTools/ModuleRulesFiles";
import { ProjectRules } from "../BuildTools/ProjectModuleRules";
import { ResolveProject } from "../BuildTools/ProjectResolution";
import {
	ProjectScriptCatalog,
	ScriptCatalogSource,
	ScriptCatalogWatchScope,
} from "../BuildTools/ProjectScriptCatalog";

let root: string;
const base =
	"import { CComponent } from \"@cse/core/Engine/Core/Component\";\n";
function Put( path: string, text: string ): string {
	const file = join( root, path );
	mkdirSync( dirname( file ), { recursive: true } );
	writeFileSync( file, text );
	return file;
}

function Module(
	Name: string,
	Entry: string,
	Type = "Runtime",
	Thread = "GameLogic",
) {
	return { Name, Entry, Type, Thread, Dependencies: ["Engine"] };
}

function Project(
	modules = [Module( "Game", "Source/Game.ts" )],
	plugins: unknown[] = [],
) {
	const file = Put( "Game/Game.cseproject", JSON.stringify( {
		FileVersion: 1, Name: "Game",
		Modules: modules.map( ( m,i )=>( {...m, Primary:i===0} ) ),
		Plugins:plugins,
	} ) );

	return ResolveProject(
		file,
		{Registry:join( root,"registry.json" ),Default:file},
	);
}

function Plugin( name: string, enabled: boolean ) {
	Put( "Plugins/"+name+"/"+name+".cseplugin",JSON.stringify( {
		FileVersion:1, Name:name, EnabledByDefault:enabled,
		Modules:[Module( name+"Module","Source/Entry.ts" )],
	} ) );
	Put( "Plugins/"+name+"/Source/Entry.ts","export const entry = 1;" );
	return Put(
		"Plugins/"+name+"/Source/Script.ts",
		base+"export class C"+name+" extends CComponent {}",
	);
}

async function Catalog(
	project: ReturnType<typeof Project>,
	mode="production",
) {
	const dirs=[join( root,"Plugins" )];
	const rules=await ProjectRules( project,dirs,RulesTargetOf( mode ) );

	return ProjectScriptCatalog( project,InstalledPluginsIn( dirs ),rules );
}

beforeEach( ()=>{
	root=mkdtempSync( join( tmpdir(),"cse-project-catalog-" ) );
} );
afterEach( ()=>rmSync( root,{recursive:true,force:true} ) );

it(
	"discovers unregistered components from selected project/plugin modules, "
		+ "not excluded or unrelated sources",
	async()=>{
		const project=Project( [
			Module( "Game","Source/Game.ts" ),
			Module( "Tools","Source/Tools/Entry.ts","Editor" ),
			Module( "Page","Source/Page/Entry.ts","Runtime","Main" ),
			Module( "Debug","Source/Debug/Entry.ts","Developer" ),
		] );
		Put( "Game/Source/Game.ts","export const game = 1;" );
		for( const folder of ["Tools","Page","Debug"] ){
			Put(
				"Game/Source/"+folder+"/Entry.ts",
				base+"export class C"+folder+" extends CComponent {}",
			);
		}
		const ts=Put(
			"Game/Source/Scripts/New.ts",
			base+"export class CNew extends CComponent { Speed = 4; }",
		);
		const js=Put(
			"Game/Source/Scripts/Other.js",
			base+"export default class COther extends CComponent {}",
		);
		Put(
			"Game/Source/Tests/Test.ts",
			base+"export class CTest extends CComponent {}",
		);
		Put(
			"Game/Source/Scripts/Game.Build.ts",
			base+"export class CBuild extends CComponent {}",
		);
		Put(
			"Game/Saved/Foreign.ts",
			base+"export class CForeign extends CComponent {}",
		);
		const enabled=Plugin( "Enabled",true );
		Plugin( "Disabled",false );
		const entries=await Catalog( project );
		expect(
			entries.map(
				( {Name,File,Module,Path} )=>( {Name,File,Module,Path} ),
			),
		)
			.toEqual( [
				{
					Name:"CNew",
					File:ts,
					Module:"Game",
					Path:"Source/Scripts/New.ts",
				},
				{
					Name:"COther",
					File:js,
					Module:"Game",
					Path:"Source/Scripts/Other.js",
				},
				{
					Name:"CEnabled",
					File:enabled,
					Module:"EnabledModule",
					Path:"../Plugins/Enabled/Source/Script.ts",
				},
			] );
		const source=ScriptCatalogSource( entries );
		expect( source ).toContain( "import(" );
		expect( source )
			.toContain( JSON.stringify( ts.replaceAll( "\\","/" ) ) );
		expect( source ).toContain( "[\"default\"]" );
		expect( source ).not.toContain( "Disabled" );
		expect( ( await Catalog( project,"development" ) ).map( e=>e.Name ) )
			.toContain( "CDebug" );
	},
);

it( "discovers project components using the public logging API", async () => {
	const project = Project();
	const imports =
		"import { CSLogger, ELogType } from "
			+ "\"@cse/core/Engine/Diagnostics/Logger\";\n";
	Put(
		"Game/Source/Game.ts",
		base + imports
		+ "export class CLogged extends CComponent { override Awake() { "
		+ "CSLogger.SetMinimumLevel(\"Runtime\", ELogType.Warning); "
		+ "CSLogger.LogWarning(\"ready\"); } }",
	);
	Put(
		"Game/Source/Other.js",
		base + imports
		+ "export class CLoggedJs extends CComponent { Awake() { "
		+ "CSLogger.LogError(\"ready\"); } }",
	);
	expect( ( await Catalog( project ) ).map( entry => entry.Name ).sort() )
		.toEqual( ["CLogged", "CLoggedJs"] );
} );

it(
	"preserves thread boundaries in shared source directories and detects "
		+ "duplicate names",
	async()=>{
		const project=Project(
			[
				Module( "Game","Source/Game.ts" ),
				Module( "Page","Source/Page.ts","Runtime","Main" ),
			],
		);
		Put(
			"Game/Source/Game.ts",
			base+"export class CGame extends CComponent {}",
		);
		Put(
			"Game/Source/Page.ts",
			base+"export class CPage extends CComponent {}",
		);
		Put(
			"Game/Source/Shared.ts",
			base+"export class CShared extends CComponent {}",
		);
		await expect( Catalog( project ) ).rejects
			.toThrow( /ambiguous.*CShared/i );
		rmSync( join( root,"Game/Source/Shared.ts" ) );
		expect( ( await Catalog( project ) ).map( e=>e.Name ) )
			.toEqual( ["CGame"] );
		Plugin( "Game",true );
		await expect( Catalog( project ) ).rejects
			.toThrow( /duplicate.*CGame/i );
	},
);

it( "rejects duplicate authored display keys before publication", async () => {
	const project = Project();
	const prefix = base
		+ "import { ShowAs } from \"@cse/core/Engine/Core/Component\";\n";
	Put( "Game/Source/A.ts", prefix
		+ "@ShowAs(\"Shared\")\nexport class CAlpha extends CComponent {}" );
	Put( "Game/Source/B.ts", prefix
		+ "@ShowAs(\"Shared\")\nexport class CBeta extends CComponent {}" );
	await expect( Catalog( project ) ).rejects
		.toThrow( /Duplicate component key Shared/ );
} );

it( "rejects labels colliding with another legacy display key", async () => {
	const project = Project();
	const prefix = base
		+ "import { ShowAs } from \"@cse/core/Engine/Core/Component\";\n";
	Put( "Game/Source/A.ts", prefix
		+ "@ShowAs(\"Renamed\")\nexport class CFoo extends CComponent {}" );
	Put( "Game/Source/B.ts", base
		+ "export class Foo extends CComponent {}" );
	await expect( Catalog( project ) ).rejects
		.toThrow( /Duplicate component key Foo/ );
} );

it(
	"rejects invalid revisions and reads additions and removals on the next "
		+ "catalog request",
	async()=>{
		const project=Project();
		const path=Put(
			"Game/Source/Script.ts",
			base+"export class CInitial extends CComponent {}",
		);
		expect( ( await Catalog( project ) ).map( e=>e.Name ) )
			.toEqual( ["CInitial"] );
		Put(
			"Game/Source/Script.ts",
			base
				+"export class CBroken extends CComponent { Speed: number = "
				+ "'x'; }",
		);
		await expect( Catalog( project ) ).rejects.toThrow( /not assignable/ );
		Put(
			"Game/Source/Script.ts",
			base+"export class CRecovered extends CComponent {}",
		);
		expect( ( await Catalog( project ) ).map( e=>e.Name ) )
			.toEqual( ["CRecovered"] );
		rmSync( path );
		expect( await Catalog( project ) ).toEqual( [] );
	},
);

it(
	"resolves the actual GamesSample catalog and enabled engine UI plugin",
	async () => {
		const engine = resolve( import.meta.dirname, ".." );
		const project = ResolveProject(
			join( engine, "Samples/GamesSample.cseproject" ),
			{ Registry: join( root, "registry.json" ), Default: "" },
		);
		const plugins = [resolve( engine, "../Modules/Engine" )];
		const rules = await ProjectRules(
			project,
			plugins,
			RulesTargetOf( "development" ),
		);
		const entries = ProjectScriptCatalog(
			project,
			InstalledPluginsIn( plugins ),
			rules,
		);

		expect( entries.map( entry => entry.Name ) )
			.toEqual( expect.arrayContaining( [
				"CLandingToast", "CFpsHud", "CGameRules", "CDistanceHud",
				"CPadCounter",
			] ) );
		expect( entries.every( entry => entry.Module.endsWith( "Sample" ) ) )
			.toBe( true );
	},
);

it( "does not traverse absent or non-directory module roots", async () => {
	const project = Project( [
		Module( "Game", "Source/Game.ts" ),
		Module( "Missing", "Missing/Entry.ts" ),
		Module( "NotDir", "NotDir/Entry.ts" ),
	] );
	Put( "Game/NotDir", "not a folder" );
	Put(
		"Game/Source/.Hidden.ts",
		base + "export class CHidden extends CComponent {}",
	);
	Put(
		"Game/Source/Any.txt",
		base + "export class CText extends CComponent {}",
	);
	expect( await Catalog( project ) ).toEqual( [] );
} );

it.each( ["development", "test", "production"] )(
	"bundles generated loaders and resolves an authored map without manual "
		+ "registration in %s",
	async ( mode ) => {
		const engine = resolve( import.meta.dirname, ".." );
		const project = Project();
		Put( "Game/Source/Game.ts", "export const game = 1;" );
		Put(
			"Game/Source/Scripts/New.ts",
			base
				+ "export class CNew extends CComponent { Value() { return 17; "
				+ "} }\nexport { CNew as LegacyNew };",
		);
		Put(
			"Game/Source/Scripts/Other.js",
			base
			+ "export default class COther extends CComponent { Value() { "
			+ "return 23; } }\nexport { COther as LegacyOther };",
		);
		Plugin( "Enabled", true );
		Put( "Plugins/Enabled/Source/Script.ts", base
			+ "export class CEnabled extends CComponent {}\n"
			+ "export { CEnabled as LegacyEnabled };" );
		Plugin( "Disabled", false );
		Put( "Plugins/Disabled/Source/Script.ts", base
			+ "export class CDisabled extends CComponent {}\n"
			+ "export { CDisabled as LegacyDisabled };" );
		const map = Put( "Game/Content/Maps/Auto.csemap", JSON.stringify( {
			version: 1, id: "auto", name: "Auto", description: "",
			entities: [{ name: "Auto", localEntityId: "auto", components: [
				{ type: "CNew", props: {} }, { type: "Other", props: {} },
				{ type: "LegacyNew", props: {} },
				{ type: "LegacyOther", props: {} },
				{ type: "CEnabled", props: {} },
				{ type: "LegacyEnabled", props: {} },
			] }],
		} ) );
		const Path = ( file: string ): string => JSON.stringify(
			file.replaceAll( "\\", "/" ),
		);
		const entry = Put( "Harness.ts", [
			"import { Components } from \"virtual:cse/script-components\";",
			"import { CSSceneRegistry } from "
			+ Path( join( engine, "Source/Engine/Scenes/SceneRegistry.ts" ) )
			+ ";",
			"import { RegisterScriptComponents } from "
			+ Path(
				join(
					engine,
					"Source/Engine/Scenes/ScriptComponentRegistration.ts",
				),
			)
			+ ";",
			"import { ValidateMapDocument } from "
			+ Path( join( engine, "Source/Engine/Scenes/MapDocument.ts" ) )
			+ ";",
			"import map from " + Path( map + "?raw" ) + ";",
			"import { CSModuleManager, Module } from "
			+ Path( join( engine, "Source/Engine/Modules/ModuleManager.ts" ) )
			+ ";",
			"const registry = new CSSceneRegistry();",
			"const modules = new CSModuleManager();",
			"for(const Name of ['Game','EnabledModule']) { "
			+ "modules.Register({Name,Type:'Runtime',LoadingPhase:'Default',"
			+ "Load:async()=>({default:Module})}); "
			+ "await modules.LoadModuleChecked(Name); }",
			"await RegisterScriptComponents(registry, modules, Components);",
			"if(Components.some(c => c.Name === 'CDisabled')) throw "
			+ "Error('Disabled plugin leaked');",
			"if(Components.some(c => c.ScriptAliases?.includes("
			+ "'LegacyDisabled'))) throw Error('Disabled alias leaked');",
			"const manifest = "
			+ "registry.ResolveMapManifest("
			+ "ValidateMapDocument(JSON.parse(map)));",
			"console.log(JSON.stringify(manifest.entities[0].components.map(c "
				+ "=> "
			+ "new c.type().Value?.() ?? 'plugin')));",
		].join( "\n" ) );
		const out = join( root, "Bundle" );
		await build( {
			configFile: false, root: engine, mode, logLevel: "silent",
			plugins: [ProjectPlugin( {
				Request: project.File, Registry: join( root, "registry.json" ),
				Default: project.File, EngineRoot: engine, Thread: "GameLogic",
				PluginsDirectories: [join( root, "Plugins" )],
			} )],
			resolve: {
				alias: {
					"@cse/core/Engine/Core/Component": join(
						engine,
						"Source/Engine/Core/Component.ts",
					),
				},
			},
			build: {
				outDir: out,
				emptyOutDir: true,
				target: "es2022",
				minify: true,
				lib: { entry, formats: ["es"] },
				rolldownOptions: {
					output: {
						entryFileNames: "entry.mjs",
						chunkFileNames: "[name]-[hash].mjs",
					},
				},
			},
		} );
		const run = spawnSync(
			process.execPath,
			[join( out, "entry.mjs" )],
			{ encoding: "utf8" },
		);

		expect( run.stderr ).toBe( "" );
		expect( run.status ).toBe( 0 );
		expect( JSON.parse( run.stdout ) )
			.toEqual( [17, 23, 17, 23, "plugin", "plugin"] );
	},
	30000,
);

it(
	"serves the generated catalog in dev but does not bundle it into Main or "
		+ "Editor",
	async () => {
		const engine = resolve( import.meta.dirname, ".." );
		const project = Project();
		Put(
			"Game/Source/Script.ts",
			base + "export class CTestScript extends CComponent {}",
		);
		const options = {
			Request: project.File, Registry: join( root, "registry.json" ),
			Default: project.File, EngineRoot: engine, Thread: "Main",
		};
		const server = await createServer( {
			configFile: false, root: engine, mode: "development",
			logLevel: "silent",
			plugins: [ProjectPlugin( options )],
			resolve: {
				alias: {
					"@cse/core/Engine/Core/Component": join(
						engine,
						"Source/Engine/Core/Component.ts",
					),
				},
			},
			server: { host: "127.0.0.1", port: 0, watch: null },
			optimizeDeps: { noDiscovery: true, include: [] },
		} );

		try {
			await server.listen( 0 );
			const url = new URL(
				"/@id/__x00__virtual:cse/script-components",
				server.resolvedUrls!.local[0]!,
			);
			const response = await fetch( url );

			expect( response.status ).toBe( 200 );
			expect( await response.text() ).toContain( "CTestScript" );
		} finally {
			await server.close();
		}
		const entry = Put(
			"Main.ts",
			"export { Components } from \"virtual:cse/script-components\";",
		);

		for ( const Target of ["Game", "Editor"] as const ) {
			const result = await build( {
				configFile: false, root: engine, mode: "production",
				logLevel: "silent",
				plugins: [ProjectPlugin( { ...options, Target } )],
				build: {
					write: false,
					lib: { entry, formats: ["es"], fileName: "main" },
				},
			} );

			expect( JSON.stringify( result ) ).not.toContain( "CTestScript" );
		}
	},
);

it(
	"watches the same eligible module directories, including declaration "
		+ "dependencies",
	() => {
		const project = Project( [
			Module( "Game","Source/Game.ts" ),
			Module( "Tools","Source/Tools/Entry.ts","Editor" ),
			Module( "Page","Source/Page/Entry.ts","Runtime","Main" ),
			Module( "Debug","Source/Debug/Entry.ts","Developer" ),
		] );
		const enabled = Plugin( "Enabled",true );
		const disabled = Plugin( "Disabled",false );
		const plugins = InstalledPluginsIn( [join( root,"Plugins" )] );
		const scope = ScriptCatalogWatchScope(
			project,
			plugins,
			RulesTargetOf( "production" ),
		);
		expect( scope.Roots )
			.toEqual( [join( root,"Game/Source" ),dirname( enabled )] );
		for ( const file of [
			join( root,"Game/Source/Scripts/Player.ts" ),
			join( root,"Game/Source/Type.d.ts" ),
			join( root,"Game/Source/Score.contract.ts" ),
			join( root,"Game/Source/New.mjs" ),enabled,
		] ) {
			expect( scope.Contains( file ),file ).toBe( true );
		}
		for ( const file of [
			join( root,"Game/Source/Notes.txt" ),
			join( root,"Game/Source/Game.Build.ts" ),
			join( root,"Game/Source/.Hidden.ts" ),
			join( root,"Game/Source/Tests/Test.ts" ),
			join( root,"Game/Source/Tools/Tool.ts" ),
			join( root,"Game/Source/Page/Entry.ts" ),
			join( root,"Game/Source/Debug/Entry.ts" ),
			join( root,"Other/Source/Foreign.ts" ),disabled,
		] ) {
			expect( scope.Contains( file ),file ).toBe( false );
		}
		expect(
			ScriptCatalogWatchScope(
				project,
				plugins,
				RulesTargetOf( "development" ),
			).Contains(
				join( root,"Game/Source/Debug/Entry.ts" ),
			),
		).toBe( true );
	},
);

it.each( ["CExisting", "Existing", "Legacy"] )(
	"rejects an exported alias colliding with component key %s",
	async key => {
		const project = Project();
		Put( "Game/Source/Existing.ts", base
			+ "import { ShowAs } from \"@cse/core/Engine/Core/Component\";\n"
			+ "@ShowAs(\"Legacy\")\n"
			+ "export class CExisting extends CComponent {}" );
		Put( "Game/Source/Alias.ts", base
			+ "export class CAlias extends CComponent {}\n"
			+ "export { CAlias as " + key + " };" );
		await expect( Catalog( project ) ).rejects
			.toThrow( "Duplicate component key " + key );
	},
);

it( "rejects duplicate project/plugin aliases", async () => {
	const project = Project();
	Put( "Game/Source/Script.ts", base
		+ "export class CProject extends CComponent {}\n"
		+ "export { CProject as LegacyShared };" );
	Plugin( "Enabled", true );
	Put( "Plugins/Enabled/Source/Script.ts", base
		+ "export class CPlugin extends CComponent {}\n"
		+ "export { CPlugin as LegacyShared };" );
	await expect( Catalog( project ) ).rejects
		.toThrow( "Duplicate component key LegacyShared" );
} );
