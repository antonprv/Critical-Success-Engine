// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { createServer as createHttpServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createServer } from "vite";
import { expect, it, vi } from "vitest";
import { ProjectPlugin } from "../BuildTools/ProjectPlugin";
import {
	CSManagedComponentCatalogRevision,
} from "../BuildTools/ManagedComponentCatalog";
import type {
	FProjectScriptCatalogSnapshot as FProjectSnapshot,
	FScriptCatalogSnapshot as FSnapshot,
} from "../Source/Engine/Projects/ProjectScriptCatalogStatus";

const Endpoint = "/__cse/script-catalog";
const Virtual = "/@id/__x00__virtual:cse/script-components";
const Base =
	"import { CComponent } from \"@cse/core/Engine/Core/Component\";\n";

function Put( file: string, contents: string ): void {
	mkdirSync( dirname( file ), { recursive: true } );
	writeFileSync( file, contents );
}

async function Fixture(
	sandbox: string,
	name: string,
	watch = true,
	Target: "Game" | "Editor" = "Game",
	ManagedCatalog?: CSManagedComponentCatalogRevision,
) {
	const engine = resolve( import.meta.dirname, ".." );
	const directory = join( sandbox, name );
	const source = join( directory, "Source" );
	const descriptor = join( directory, name + ".cseproject" );
	const file = join( source, "Initial.ts" );
	const host = join( sandbox, name + "Host" );
	const plugins = join( sandbox, name + "Plugins" );
	const plugin = join( plugins, "Scripts" );
	const pluginSource = join( plugin, "Source" );
	Put( join( plugin, "Scripts.cseplugin" ), JSON.stringify( {
		FileVersion: 1, Name: name + "Scripts", EnabledByDefault: true,
		Modules: [
			{
				Name: name + "ScriptModule",
				Entry: "Source/Module.ts",
				Dependencies: ["Engine"],
			},
		],
	} ) );
	Put( join( pluginSource, "Module.ts" ), "export const module = 1;" );
	mkdirSync( host, { recursive: true } );
	Put( descriptor, JSON.stringify( {
		FileVersion: 1, Name: name,
		Modules: [
			{
				Name: name,
				Primary: true,
				Entry: "Source/Game.ts",
				Dependencies: ["Engine"],
			},
		],
	} ) );
	Put( join( source, "Game.ts" ), "export const game = 1;" );
	Put(
		file,
		Base + "export class C" + name + " extends CComponent { Speed = 1; }",
	);
	const server = await createServer( {
		configFile: false, root: host, mode: "development", logLevel: "silent",
		cacheDir: join( host, "cache" ),
		plugins: [ProjectPlugin( {
			Request: descriptor, Registry: join( sandbox, "registry.json" ),
			Default: descriptor, EngineRoot: engine, Thread: "Main",
			WatchScriptCatalog: watch, Target, PluginsDirectories: [plugins],
			...( ManagedCatalog ? { ManagedCatalog } : {} ),
		} )],
		resolve: {
			alias: {
				"@cse/core/Engine/Core/Component": join(
					engine,
					"Source/Engine/Core/Component.ts",
				),
			},
		},
		server: { host: "127.0.0.1", port: 0, hmr: false },
		optimizeDeps: { noDiscovery: true, include: [] },
	} );

	try {
		await server.listen( 0 );
	} catch ( error ) {
		await server.close(); throw error;
	}
	const origin = server.resolvedUrls!.local[0]!;
	const request = ( path: string, init?: RequestInit ) => fetch(
		new URL( path, origin ),
		init,
	);
	const catalogSnapshot = async (): Promise<FProjectSnapshot> => {
		const response = await request( Endpoint );
		expect( response.status ).toBe( 200 );
		expect( response.headers.get( "Cache-Control" ) ).toBe( "no-store" );
		return await response.json() as FProjectSnapshot;
	};
	const snapshot = async (): Promise<FSnapshot> => (
		( await catalogSnapshot() ).status
	);

	return {
		server, directory, source, file, request, snapshot, catalogSnapshot,
		pluginSource,
	};
}
const Wait = { timeout: 20000, interval: 100 };
async function Ready(
	fixture: Awaited<ReturnType<typeof Fixture>>,
	after = 0,
): Promise<FSnapshot> {
	return vi.waitFor( async () => {
		const status = await fixture.snapshot();
		expect( status.state, status.error ?? undefined ).toBe( "ready" );
		expect( status.revision ).toBeGreaterThan( after );
		expect( status.completed ).toBe( status.revision );
		expect( status.successful ).toBe( status.revision );
		return status;
	}, Wait );
}
it(
	"publishes last-good metadata and refreshes the actual virtual module on "
		+ "external add/change/unlink without restarting either project",
	async () => {
		const sandbox = mkdtempSync( join( tmpdir(), "cse-script-revision-" ) );
		const fixtures: Awaited<ReturnType<typeof Fixture>>[] = [];

		try {
			const moon = await Fixture( sandbox, "Moon" );
			fixtures.push( moon );
			const sun = await Fixture( sandbox, "Sun" ); fixtures.push( sun );
			const initial = await Ready( moon );
			const other = await Ready( sun );
			expect( initial.entries.map( e => e.Name ) ).toEqual( ["CMoon"] );
			expect( other.entries.map( e => e.Name ) ).toEqual( ["CSun"] );
			expect( await ( await moon.request( Virtual ) ).text() )
				.toContain( "CMoon" );
			await vi.waitFor(
				() => expect(
					moon.server.watcher.getWatched()[moon.source] ?? [],
				)
					.toContain( "Initial.ts" ),
				Wait,
			);
			await vi.waitFor(
				() => expect(
					sun.server.watcher.getWatched()[sun.source] ?? [],
				)
					.toContain( "Initial.ts" ),
				Wait,
			);

			const added = join( moon.source, "Added.js" );
			Put(
				added,
				Base + "export default class CAdded extends CComponent {}",
			);
			const withAdded = await Ready( moon, initial.revision );
			expect( withAdded.entries.map( e=>e.Name ).sort() )
				.toEqual( ["CAdded","CMoon"] );
			expect( await ( await moon.request( Virtual ) ).text() )
				.toContain( "CAdded" );

			Put(
				moon.file,
				Base
				+ "export class CMoon extends CComponent { Speed: number = "
				+ "'bad'; }",
			);
			const failed = await vi.waitFor( async()=>{
				const status=await moon.snapshot();
				expect( status.state ).toBe( "failed" );
				expect( status.revision ).toBeGreaterThan( withAdded.revision );
				return status;
			},Wait );
			expect( failed.completed ).toBe( failed.revision );
			expect( failed.successful ).toBe( withAdded.successful );
			expect( failed.entries ).toEqual( withAdded.entries );
			expect( failed.error ).toContain( "not assignable" );
			expect( ( await moon.request( Virtual ) ).status ).toBe( 500 );

			Put(
				moon.file,
				Base + "export class CMoon extends CComponent { Speed = 7; }",
			);
			const recovered=await Ready( moon,failed.revision );
			expect( recovered.entries.find( e=>e.Name==="CMoon" )?.Text )
				.toContain( "Speed = 7" );
			expect( recovered.error ).toBeNull();
			expect( ( await moon.request( Virtual ) ).status ).toBe( 200 );
			rmSync( added );
			const removed=await Ready( moon,recovered.revision );
			expect( removed.entries.map( e=>e.Name ) ).toEqual( ["CMoon"] );
			expect( await ( await moon.request( Virtual ) ).text() ).not
				.toContain( "CAdded" );
			const irrelevant = join( moon.source, "Notes.txt" );
			const seen = vi.fn();
			moon.server.watcher.on( "add", seen );
			Put( irrelevant, "not a script" );
			await vi.waitFor(
				() => expect(
					seen.mock.calls.some( ( [file] ) => file === irrelevant ),
				).toBe( true ),
				Wait,
			);
			moon.server.watcher.off( "add", seen );
			expect( await moon.snapshot() ).toEqual( removed );
			expect( ( await moon.request( Endpoint + "/other" ) ).status )
				.toBe( 404 );
			await vi.waitFor(
				() => expect(
					moon.server.watcher.getWatched()[moon.pluginSource] ?? [],
				).toContain( "Module.ts" ),
				Wait,
			);
			Put(
				join( moon.pluginSource,"Bonus.ts" ),
				Base + "export class CBonus extends CComponent {}",
			);
			const withPlugin=await Ready( moon,removed.revision );
			expect( withPlugin.entries.map( e=>[e.Name,e.Module] ) ).toEqual( [
				["CMoon","Moon"],["CBonus","MoonScriptModule"],
			] );
			expect( await ( await moon.request( Virtual ) ).text() )
				.toContain( "CBonus" );
			expect( await sun.snapshot() ).toEqual( other );
			const denied=await moon.request( Endpoint,{method:"POST"} );
			expect( denied.status ).toBe( 405 );
			expect( denied.headers.get( "Allow" ) ).toBe( "GET" );
		} finally {
			for( const fixture of fixtures.reverse() ) {
				await fixture.server.close();
			}
			rmSync( sandbox,{recursive:true,force:true} );
		}
	},
	120000,
);

it(
	"keeps the owned HTTP status readable while the real compiler runs",
	async () => {
		const sandbox = mkdtempSync(
			join( tmpdir(), "cse-catalog-http-status-" ),
		);
		let fixture: Awaited<ReturnType<typeof Fixture>> | undefined;
		let probe: ReturnType<typeof spawn> | undefined;

		try {
			fixture = await Fixture( sandbox, "Moon" );
			const initial = await Ready( fixture );
			await vi.waitFor( () => expect(
				fixture!.server.watcher.getWatched()[fixture!.source] ?? [],
			).toContain( "Initial.ts" ), Wait );
			const url = new URL(
				Endpoint,
				fixture.server.resolvedUrls!.local[0]!,
			);
			const generated = join( fixture.source, "Generated.ts" );
			// Write from another process: the test runner hosts Vite, so
			// synchronous fixture writes here would themselves block the server
			// event loop.
			probe = spawn(
				process.execPath,
				[
					"--input-type=module",
					"-e",
					[
						"import { writeFileSync } from 'node:fs';",
						"const [url, file, base, after] = "
							+ "process.argv.slice(1);",
						"const declarations = Array.from({length:5000}, (_, "
							+ "index) "
						+ "=>",
						" 'export class CGenerated' + index + ' extends "
							+ "CComponent "
						+ "{ Speed "
				+ "= ' + index + '; }'",
						").join('\\n');",
						"writeFileSync(file, base + declarations);",
						"console.log('probe-ready');",
						"const errors = []; let building = false, ready = "
							+ "false;",
						"for (let i = 0; i < 300; i++) {",
						" try {",
						"  const response = await fetch(url, {signal: "
				+ "AbortSignal.timeout(2000)});",
						"  if (!response.ok) throw Error('HTTP ' + "
						+ "response.status);",
						"  const payload = await response.json();",
						"  const status = payload.status;",
						"  if (status.revision > Number(after)) {",
						"   if (status.state === 'building') building = true;",
						"   if (status.state === 'ready') { ready = true; "
							+ "break; }",
						"  }",
						" } catch (error) { errors.push(String(error)); }",
						" await new Promise(resolve => setTimeout(resolve, "
							+ "100));",
						"}",
						"console.log(JSON.stringify({building, ready, "
							+ "errors}));",
					].join( "\n" ),
					url.href,
					generated,
					Base,
					String( initial.revision ),
				],
				{
					stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
				},
			);
			let output = "";
			const child = probe;
			const complete = new Promise<number | null>(
				( resolve, reject ) => {
					child.on( "error", reject );
					child.on( "close", resolve );
				},
			);
			child.stdout!.on( "data", chunk => {
				output += String( chunk );
			} );
			child.stderr!.on( "data", chunk => {
				output += String( chunk );
			} );
			await vi.waitFor(
				() => expect( output ).toContain( "probe-ready" ),
				Wait,
			);
			expect( await complete ).toBe( 0 );
			const lastLine = output.trim().split( "\n" )
				.at( -1 )!;
			const result = JSON.parse( lastLine );

			expect( result.errors ).toEqual( [] );
			expect( result.building ).toBe( true );
			expect( result.ready ).toBe( true );
			expect( ( await fixture.snapshot() ).entries.some(
				entry => entry.Name === "CGenerated4999",
			) ).toBe( true );
		} finally {
			probe?.kill();
			await fixture?.server.close();
			rmSync( sandbox, { recursive: true, force: true } );
		}
	},
	120000,
);

it.each( [[false,"Game"],[true,"Editor"]] as const )(
	"does not install the catalog HTTP endpoint with watch=%s and target=%s",
	async ( watch,Target ) => {
		const sandbox=mkdtempSync( join( tmpdir(),"cse-script-no-endpoint-" ) );
		let fixture: Awaited<ReturnType<typeof Fixture>> | undefined;

		try {
			fixture=await Fixture( sandbox,"Other",watch,Target );
			expect( ( await fixture.request( Endpoint ) ).status ).toBe( 404 );
		} finally {
			await fixture?.server.close();
			rmSync( sandbox,{recursive:true,force:true} );
		}
	},
);

it(
	"does not install the persistent catalog on a middleware-only Game "
		+ "consumer",
	async()=>{
		const sandbox=mkdtempSync( join( tmpdir(),"cse-script-middleware-" ) );
		const descriptor=join( sandbox,"Game.cseproject" );
		Put(
			descriptor,
			JSON.stringify(
				{
					FileVersion:1,
					Name:"Game",
					Modules:[{Name:"Game",Entry:"Source/Game.ts",Primary:true}],
				},
			),
		);
		let server: Awaited<ReturnType<typeof createServer>> | undefined;
		let http: ReturnType<typeof createHttpServer> | undefined;

		try {
			server=await createServer( {
				configFile:false,root:sandbox,logLevel:"silent",
				plugins:[
					ProjectPlugin(
						{
							Request:descriptor,
							Default:descriptor,
							WatchScriptCatalog:true,
						},
					),
				],
				server:{middlewareMode:true,watch:null,hmr:false},
				optimizeDeps:{noDiscovery:true,include:[]},
			} );
			expect( server.httpServer ).toBeNull();
			http=createHttpServer( server.middlewares );
			await new Promise<void>( yes=>http!.listen( 0,"127.0.0.1",yes ) );
			const address=http.address() as {port:number};
			const response=await fetch(
				"http://127.0.0.1:"+address.port+Endpoint,
			);
			expect( response.status ).toBe( 404 );
		} finally {
			if( http ){
				http.closeAllConnections();
				await new Promise<void>( yes=>http!.close( ()=>yes() ) );
			}
			await server?.close();
			rmSync( sandbox,{recursive:true,force:true} );
		}
	},
);


it(
	"transports managed metadata beside the JS catalog and preserves its "
		+ "last-good revision",
	async () => {
		const sandbox = mkdtempSync(
			join( tmpdir(), "cse-script-managed-transport-" ),
		);
		const managed = new CSManagedComponentCatalogRevision();
		let fixture: Awaited<ReturnType<typeof Fixture>> | undefined;

		try {
			fixture = await Fixture( sandbox, "Moon", true, "Game", managed );
			const javascript = await Ready( fixture );
			const initial = await fixture.catalogSnapshot();
			expect( initial.status ).toEqual( javascript );
			expect( initial.managed ).toEqual( {
				state: "absent", revision: 0, completed: 0, successful: 0,
				error: null, catalog: null,
			} );

			const catalog = {
				AssemblyName: "Moon",
				ModuleVersionId: "11111111-2222-4333-8444-555555555555",
				Components: [{
					Name: "BallWatcher",
					FullName: "Moon.Scripts.BallWatcher",
					DisplayName: null,
					ScriptAliases: ["BallWatcher"],
					Members: [],
					SourceLocations: [],
				}],
			};
			managed.Begin( 1 );
			managed.Succeed( 1, catalog );
			const ready = await vi.waitFor( async () => {
				const snapshot = await fixture!.catalogSnapshot();
				expect( snapshot.managed.state ).toBe( "ready" );
				expect( snapshot.managed.catalog ).toEqual( catalog );
				return snapshot;
			}, Wait );

			managed.Begin( 2 );
			managed.Fail( 2, "managed compile failed" );
			const failed = await vi.waitFor( async () => {
				const snapshot = await fixture!.catalogSnapshot();
				expect( snapshot.managed.state ).toBe( "failed" );
				expect( snapshot.managed.revision ).toBe( 2 );
				return snapshot;
			}, Wait );
			expect( failed.status ).toEqual( ready.status );
			expect( failed.managed.successful ).toBe( 1 );
			expect( failed.managed.catalog ).toEqual( catalog );
			expect( failed.managed.error ).toBe( "managed compile failed" );
		}
		finally {
			await fixture?.server.close();
			rmSync( sandbox, { recursive: true, force: true } );
		}
	},
);
