// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EventEmitter } from "node:events";
import { createServer as createHttpServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
	createServer, type Plugin, type ResolvedConfig, type ViteDevServer,
} from "vite";
import { afterEach, expect, it, vi } from "vitest";
import type { FInstalledPlugin } from "../BuildTools/InstalledPlugins.ts";
import { RulesTargetOf } from "../BuildTools/ModuleRulesFiles.ts";
import {
	EngineModuleEntries, ProjectPlugin, ProjectWarmupFiles,
	WarmupProjectFiles,
} from "../BuildTools/ProjectPlugin.ts";
import type { FBuildProjectRules } from "../BuildTools/ProjectModuleRules.ts";
import { CoreSources } from "../BuildTools/ProjectModuleRules.ts";
import type { FResolvedProject } from "../BuildTools/ProjectResolution.ts";
import {
	EModuleLoadingPhase, EModuleThread, EModuleType,
} from "../Source/Engine/Modules/ModuleManager.ts";
import type {
	FCsePlugin, FProjectModule,
} from "../Source/Engine/Projects/ProjectDescriptor.ts";

const projectFile = resolve( CoreSources, "../Samples/GamesSample.cseproject" );
const templates = resolve( CoreSources, "../../../Templates" );
const plugins = resolve( CoreSources, "../../Modules/Engine" );
const engineRoot = resolve( CoreSources, ".." );

function Module(
	name: string,
	type: EModuleType,
	entry: string,
): FProjectModule {
	return {
		Name: name,
		Type: type,
		LoadingPhase: EModuleLoadingPhase.Default,
		Primary: false,
		Dependencies: [],
		Thread: EModuleThread.Any,
		Entry: entry,
	};
}

function ProjectPluginFor(
	target: "Game" | "Editor",
	command: "serve" | "build" = "serve",
	mode: "development" | "production" = "development",
	warmup = true,
): Plugin {
	const plugin = ProjectPlugin( {
		Request: projectFile,
		Default: projectFile,
		Target: target,
		Warmup: warmup,
		EngineRoot: engineRoot,
		ImportRoots: [templates],
		PluginsDirectories: [plugins],
	} );
	const hook = plugin.configResolved;

	if ( typeof hook !== "function" ) {
		throw new Error( "ProjectPlugin must provide a configResolved hook" );
	}
	const resolveConfig = hook as unknown as (
		config: ResolvedConfig,
	) => void;
	resolveConfig( { command, mode } as unknown as ResolvedConfig );

	return plugin;
}

function ConfigureServer( plugin: Plugin, server: ViteDevServer ): void {
	const hook = plugin.configureServer;

	if ( typeof hook !== "function" ) {
		throw new Error( "ProjectPlugin must provide a configureServer hook" );
	}
	const configure = hook as unknown as (
		this: unknown,
		server: ViteDevServer,
	) => void;
	configure.call( {}, server );
}

function FakeServer(
	httpServer: EventEmitter | null,
	result: { code: string } | null = { code: "" },
) {
	const transformRequest = vi.fn( async ( _url: string ) => result );
	const invalidateAll = vi.fn();
	const loggerInfo = vi.fn();
	const loggerError = vi.fn();
	const middlewareUse = vi.fn<( middleware: (
		request: IncomingMessage, response: ServerResponse, next: () => void,
	) => void ) => void>();
	const server = {
		httpServer,
		config: {
			root: engineRoot,
			logger: { error: loggerError, info: loggerInfo },
		},
		middlewares: { use: middlewareUse },
		environments: { client: { moduleGraph: { invalidateAll } } },
		transformRequest,
	} as unknown as ViteDevServer;

	return {
		server, transformRequest, loggerInfo, loggerError,
		middlewareUse, invalidateAll,
	};
}

let sandbox: string;
let marker: string;

afterEach( () => {
	if ( sandbox ) {
		rmSync( sandbox, { recursive: true, force: true } );
	}
	if ( marker ) {
		Reflect.deleteProperty( globalThis, marker );
	}
} );

it( "warms only allowed project modules and enabled plugins", () => {
	const enabledPlugin = {
		Name: "Enabled",
		Modules: [
			Module( "EnabledModule", EModuleType.Runtime, "Enabled.ts" ),
			Module( "EditorOnlyPlugin", EModuleType.Editor, "EditorOnly.ts" ),
		],
	} as unknown as FCsePlugin;
	const disabledPlugin = {
		Name: "Disabled",
		Modules: [
			Module( "DisabledModule", EModuleType.Runtime, "Disabled.ts" ),
		],
	} as unknown as FCsePlugin;
	const project = {
		Directory: "C:/Game",
		Project: {
			Modules: [
				Module( "RuntimeModule", EModuleType.Runtime, "Runtime.ts" ),
				Module( "EditorModule", EModuleType.Editor, "Editor.ts" ),
				Module(
					"DeveloperModule",
					EModuleType.Developer,
					"Developer.ts",
				),
			],
		},
	} as FResolvedProject;
	const installed = [
		{ Folder: "C:/Plugins/Enabled", Plugin: enabledPlugin },
		{ Folder: "C:/Plugins/Disabled", Plugin: disabledPlugin },
	] as FInstalledPlugin[];
	const target = RulesTargetOf( "development", {}, "Game" );
	const rules = {
		EnabledEngine: [EngineModuleEntries[0]!.Name],
	} as FBuildProjectRules;
	const files = ProjectWarmupFiles(
		project, installed, [enabledPlugin], rules, target,
	);

	expect( files ).toContain( resolve( CoreSources, "App.ts" ) );
	expect( files ).toContain(
		resolve( CoreSources, "Workers/Orchestrator.ts" ),
	);
	expect( files ).toContain( resolve( "C:/Game", "Runtime.ts" ) );
	expect( files ).not.toContain( resolve( "C:/Game", "Editor.ts" ) );
	expect( files ).toContain( resolve( "C:/Game", "Developer.ts" ) );
	expect( files ).toContain(
		resolve( "C:/Plugins/Enabled", "Enabled.ts" ),
	);
	expect( files ).not.toContain(
		resolve( "C:/Plugins/Disabled", "Disabled.ts" ),
	);
	expect( files ).not.toContain(
		resolve( "C:/Plugins/Enabled", "EditorOnly.ts" ),
	);
	expect( files ).toContain(
		resolve( CoreSources, EngineModuleEntries[0]!.Entry ),
	);
	expect( files ).not.toContain(
		resolve( CoreSources, EngineModuleEntries[1]!.Entry ),
	);

	const productionTarget = RulesTargetOf( "production", {}, "Game" );
	const productionFiles = ProjectWarmupFiles(
		project, installed, [enabledPlugin], rules, productionTarget,
	);
	expect( productionFiles ).not.toContain(
		resolve( "C:/Game", "Developer.ts" ),
	);
	expect( new Set( files ).size ).toBe( files.length );
} );

it( "starts Game warmup after the HTTP server is listening", async () => {
	const plugin = ProjectPluginFor( "Game" );
	const httpServer = new EventEmitter();
	const fake = FakeServer( httpServer );

	ConfigureServer( plugin, fake.server );
	expect( fake.transformRequest ).not.toHaveBeenCalled();

	httpServer.emit( "listening" );
	await vi.waitFor(
		() => expect( fake.loggerInfo ).toHaveBeenCalledWith(
			"[cse-project-warmup] ready",
		),
		{ timeout: 10000, interval: 50 },
	);

	const urls = fake.transformRequest.mock.calls.map( ( [url] ) => url );
	expect( urls ).toContain( "/Source/App.ts" );
	expect( urls ).toContain( "/Source/Workers/Orchestrator.ts" );
	expect(
		urls.some( ( url ) => url.startsWith( "/@fs/" )
			&& url.includes( "FirstPerson/Source/TemplateProjectModule.ts" ) ),
	).toBe( true );
	expect( fake.loggerError ).not.toHaveBeenCalled();
} );

it( "does not warm Editor/Program, build, or middleware-only servers", () => {
	const editor = ProjectPluginFor( "Editor" );
	const editorHttp = new EventEmitter();
	const editorServer = FakeServer( editorHttp );
	ConfigureServer( editor, editorServer.server );
	editorHttp.emit( "listening" );
	expect( editorServer.transformRequest ).not.toHaveBeenCalled();

	const build = ProjectPluginFor( "Game", "build", "production" );
	const buildHttp = new EventEmitter();
	const buildServer = FakeServer( buildHttp );
	ConfigureServer( build, buildServer.server );
	buildHttp.emit( "listening" );
	expect( buildServer.transformRequest ).not.toHaveBeenCalled();

	const middleware = ProjectPluginFor( "Game" );
	const middlewareServer = FakeServer( null );
	ConfigureServer( middleware, middlewareServer.server );
	expect( middlewareServer.transformRequest ).not.toHaveBeenCalled();
} );

it( "does not warm a Game server without explicit opt-in", () => {
	const plugin = ProjectPluginFor( "Game", "serve", "development", false );
	const httpServer = new EventEmitter();
	const fake = FakeServer( httpServer );
	ConfigureServer( plugin, fake.server );
	expect( httpServer.listenerCount( "listening" ) ).toBe( 0 );
	expect( fake.middlewareUse ).toHaveBeenCalled();
	httpServer.emit( "listening" );
	expect( fake.transformRequest ).not.toHaveBeenCalled();
} );

it( "logs warmup failures without failing the HTTP server", async () => {
	const plugin = ProjectPluginFor( "Game" );
	const httpServer = new EventEmitter();
	const fake = FakeServer( httpServer, null );

	ConfigureServer( plugin, fake.server );
	httpServer.emit( "listening" );
	await vi.waitFor(
		() => expect( fake.loggerError ).toHaveBeenCalled(),
		{ timeout: 10000, interval: 50 },
	);

	expect( fake.transformRequest ).toHaveBeenCalled();
	expect( fake.loggerInfo ).not.toHaveBeenCalled();
	expect( fake.loggerError.mock.calls[0]?.[0] ).toContain(
		"[cse-project-warmup]",
	);
} );

it(
	"pre-transforms entry and static imports without executing their code",
	async () => {
		sandbox = mkdtempSync( join( tmpdir(), "cse-dev-warmup-" ) );
		marker = "__CSE_VITE_WARMUP_EXECUTED__";
		Reflect.deleteProperty( globalThis, marker );
		const entry = join( sandbox, "entry.ts" );
		const dependency = join( sandbox, "dependency.ts" );
		mkdirSync( sandbox, { recursive: true } );
		writeFileSync(
			dependency,
			"globalThis." + marker + " = true; export const warmed = 42;",
		);
		writeFileSync(
			entry,
			"globalThis." + marker + " = true; import { warmed } from "
				+ "\"./dependency\"; export { warmed };",
		);
		const server = await createServer( {
			configFile: false,
			root: sandbox,
			logLevel: "silent",
			server: {
				host: "127.0.0.1",
				port: 0,
				hmr: false,
				preTransformRequests: false,
			},
		} );

		try {
			await server.listen( 0 );
			// Vite's one-shot crawl can finish before project warmup starts.
			await server.environments.client.waitForRequestsIdle();
			await WarmupProjectFiles( server, [entry] );
			const graph = server.environments.client.moduleGraph;
			const entryModule = await graph.getModuleByUrl( "/entry.ts" );
			const dependencyModule = await graph.getModuleByUrl(
				"/dependency.ts",
			);
			expect( entryModule ).toBeDefined();
			expect( entryModule?.transformResult ).not.toBeNull();
			expect( dependencyModule ).toBeDefined();
			expect( dependencyModule?.transformResult ).not.toBeNull();
			expect( Reflect.get( globalThis, marker ) ).toBeUndefined();
		}
		finally {
			await server.close();
		}
	},
	30000,
);

it(
	"follows external static re-exports and cycles without loading lazy code",
	async () => {
		sandbox = mkdtempSync( join( tmpdir(), "cse-warmup-graph-" ) );
		const root = join( sandbox, "Engine" );
		const external = join( sandbox, "My Game" );
		mkdirSync( root );
		mkdirSync( external );
		const entry = join( root, "entry.ts" );
		writeFileSync(
			entry, "export { value } from \"../My Game/dependency.ts\"; "
				+ "export { virtualValue } from \"virtual:fixture\";",
		);
		writeFileSync(
			join( external, "dependency.ts" ),
			"export { value } from \"./nested.ts\"; import(\"./lazy.ts\");",
		);
		writeFileSync(
			join( external, "nested.ts" ),
			"import \"../Engine/entry.ts\"; export const value = 42;",
		);
		writeFileSync(
			join( external, "lazy.ts" ),
			"throw new Error(\"executed\");",
		);
		const server = await createServer( {
			configFile: false, root, logLevel: "silent",
			plugins: [{
				name: "warmup-virtual-fixture",
				resolveId: id => id === "virtual:fixture"
					? "\0virtual:fixture"
					: null,
				load: id => id === "\0virtual:fixture"
					? "export const virtualValue = 7;" : null,
			}],
			server: {
				host: "127.0.0.1", port: 0, hmr: false,
				preTransformRequests: false, fs: { allow: [sandbox] },
			},
		} );

		try {
			await server.listen( 0 );
			await WarmupProjectFiles( server, [entry] );
			const graph = server.environments.client.moduleGraph;

			for ( const file of ["dependency.ts", "nested.ts"] ) {
				const modules = graph.getModulesByFile(
					join( external, file ).replaceAll( "\\", "/" ),
				);
				expect( [...( modules ?? [] )].some(
					module => module.transformResult !== null,
				) ).toBe( true );
			}
			const virtual = graph.getModuleById( "\0virtual:fixture" );
			expect( virtual?.transformResult ).toBeTruthy();
			const lazy = graph.getModulesByFile(
				join( external, "lazy.ts" ).replaceAll( "\\", "/" ),
			);
			expect( [...( lazy ?? [] )].every(
				module => module.transformResult === null,
			) ).toBe( true );
		}
		finally {
			await server.close();
		}
	},
	30000,
);


it(
	"warms worker entrypoints and their static imports without running them",
	async () => {
		sandbox = mkdtempSync( join( tmpdir(), "cse-warmup-worker-" ) );
		marker = "__CSE_VITE_WORKER_WARMUP_EXECUTED__";
		Reflect.deleteProperty( globalThis, marker );
		const entry = join( sandbox, "entry.ts" );
		const workerDirectory = join( sandbox, "Worker Files" );
		mkdirSync( workerDirectory );
		const worker = join( workerDirectory, "worker.ts" );
		const dependency = join( workerDirectory, "worker-dependency.ts" );
		const sharedWorker = join( workerDirectory, "shared-worker.ts" );
		const sharedDependency = join(
			workerDirectory, "shared-dependency.ts",
		);
		writeFileSync(
			entry,
			"new Worker(new URL(\"./Worker Files/worker.ts\", "
				+ "import.meta.url), { type: \"module\" }); "
				+ "new SharedWorker(new URL(\"./Worker "
				+ "Files/shared-worker.ts\", import.meta.url), "
				+ "{ type: \"module\" });",
		);
		writeFileSync(
			worker,
			"globalThis." + marker
				+ " = true; import \"./worker-dependency.ts\";",
		);
		writeFileSync( dependency, "export const ready = true;" );
		writeFileSync(
			sharedWorker,
			"globalThis." + marker
				+ " = true; import \"./shared-dependency.ts\";",
		);
		writeFileSync( sharedDependency, "export const ready = true;" );
		const server = await createServer( {
			configFile: false, root: sandbox, logLevel: "silent",
			server: {
				host: "127.0.0.1", port: 0, hmr: false,
				preTransformRequests: false,
			},
		} );

		try {
			await server.listen( 0 );
			await WarmupProjectFiles( server, [entry] );
			const graph = server.environments.client.moduleGraph;
			const slash = String.fromCharCode( 92 );
			const workerModules = graph.getModulesByFile(
				worker.replaceAll( slash, "/" ),
			);
			const dependencyModules = graph.getModulesByFile(
				dependency.replaceAll( slash, "/" ),
			);
			const sharedWorkerModules = graph.getModulesByFile(
				sharedWorker.replaceAll( slash, "/" ),
			);
			const sharedDependencyModules = graph.getModulesByFile(
				sharedDependency.replaceAll( slash, "/" ),
			);
			expect( [...( workerModules ?? [] )].some(
				module => module.transformResult !== null,
			) ).toBe( true );
			expect( [...( dependencyModules ?? [] )].some(
				module => module.transformResult !== null,
			) ).toBe( true );
			expect( [...( sharedWorkerModules ?? [] )].some(
				module => module.transformResult !== null,
			) ).toBe( true );
			expect( [...( sharedDependencyModules ?? [] )].some(
				module => module.transformResult !== null,
			) ).toBe( true );
			expect( Reflect.get( globalThis, marker ) ).toBeUndefined();
		}
		finally {
			await server.close();
		}
	},
	30000,
);

it(
	"resolves only local static browser imports in transformed code",
	async () => {
		const fake = FakeServer( null );
		fake.transformRequest.mockImplementation( async url => ( {
			code: url === "/Source/App.ts" ? [
				"import \"./local.js\";",
				"export { value } from \"../peer.js\";",
				"import \"https://example.invalid/module.js\";",
				"import \"//example.invalid/another.js\";",
				"import \"external-package\";",
				"import(\"/lazy.js\");",
				"new Worker(new URL(\"./worker-relative.js\", "
					+ "import.meta.url));",
				"new Worker(new URL(\"../worker-parent.js\", "
					+ "import.meta.url));",
				"new Worker(new URL(\"/worker-root.js\", import.meta.url));",
				"new Worker(new URL(\"https://example.invalid/worker.js\", "
					+ "import.meta.url));",
				"new Worker(new URL(\"//example.invalid/worker.js\", "
					+ "import.meta.url));",
				"new Worker(\"/worker-no-url.js\");",
				"new Worker(new Other(\"./worker-not-url.js\"));",
				"new Worker(new "
					+ "(workerUrlFactory)(\"./worker-expression.js\"));",
				"new Worker(new URL(workerPath, import.meta.url));",
				"new Worker();",
				"new Worker(new URL());",
			].join( "\n" ) : "",
		} ) );
		await WarmupProjectFiles(
			fake.server,
			[resolve( CoreSources, "App.ts" )],
		);
		expect( fake.transformRequest.mock.calls ).toEqual( [
			["/Source/App.ts"], ["/Source/local.js"], ["/peer.js"],
			["/Source/worker-relative.js"], ["/worker-parent.js"],
			["/worker-root.js"],
		] );
	},
);

it.each( [
	["string failure", "string failure"],
	[
		Object.assign( new Error( "no stack" ), { stack: undefined } ),
		"no stack",
	],
] )( "reports warmup rejection %s", async ( error, detail ) => {
	const plugin = ProjectPluginFor( "Game" );
	const httpServer = new EventEmitter();
	const fake = FakeServer( httpServer );
	fake.transformRequest.mockRejectedValueOnce( error );
	ConfigureServer( plugin, fake.server );
	httpServer.emit( "listening" );
	await vi.waitFor( () => expect( fake.loggerError ).toHaveBeenCalledWith(
		"[cse-project-warmup] " + detail,
	), { timeout: 10000, interval: 50 } );
	expect( fake.loggerInfo ).not.toHaveBeenCalled();
} );

function ReadReadiness(
	fake: ReturnType<typeof FakeServer>,
	url: string | undefined = "/__cse/modules-ready",
	method = "GET",
) {
	const headers = new Map<string, string>();
	const response = {
		statusCode: 0,
		setHeader: ( name: string, value: string ) => {
			headers.set( name, value );
		},
		end: vi.fn(),
	};
	const next = vi.fn();

	for ( const [middleware] of fake.middlewareUse.mock.calls ) {
		middleware(
			{ url, method } as IncomingMessage,
			response as unknown as ServerResponse,
			next,
		);
		if ( response.end.mock.calls.length > 0 ) {
			break;
		}
	}
	return { response, headers, next };
}

it( "publishes initial module readiness independently of HTTP", async () => {
	const http = new EventEmitter();
	const fake = FakeServer( http );
	ConfigureServer( ProjectPluginFor( "Game" ), fake.server );

	const initial = ReadReadiness( fake, "/__cse/modules-ready?check=1" );
	expect( initial.response.statusCode ).toBe( 202 );
	expect( initial.headers.get( "Cache-Control" ) ).toBe( "no-store" );
	expect( initial.headers.get( "Content-Type" ) ).toContain(
		"application/json",
	);
	expect( JSON.parse( initial.response.end.mock.calls[0]![0] ) )
		.toEqual( { state: "preparing" } );
	expect( fake.transformRequest ).not.toHaveBeenCalled();

	http.emit( "listening" );
	await vi.waitFor( () => expect( fake.loggerInfo ).toHaveBeenCalled() );
	const ready = ReadReadiness( fake );
	expect( ready.response.statusCode ).toBe( 200 );
	expect( JSON.parse( ready.response.end.mock.calls[0]![0] ) )
		.toEqual( { state: "ready" } );
} );

it(
	"bounds failure diagnostics and does not share readiness between servers",
	async () => {
		const http = new EventEmitter();
		const failed = FakeServer( http );
		const other = FakeServer( new EventEmitter() );
		const message = "broken import " + "x".repeat( 3000 );
		const error = Object.assign(
			new Error( message ),
			{ stack: "private stack" },
		);
		failed.transformRequest.mockRejectedValueOnce( error );
		ConfigureServer( ProjectPluginFor( "Game" ), failed.server );
		ConfigureServer( ProjectPluginFor( "Game" ), other.server );
		http.emit( "listening" );
		await vi.waitFor(
			() => expect( failed.loggerError ).toHaveBeenCalled(),
		);

		const result = ReadReadiness( failed );
		expect( result.response.statusCode ).toBe( 500 );
		expect( JSON.parse( result.response.end.mock.calls[0]![0] ) )
			.toEqual( { state: "failed", error: message.slice( 0, 2048 ) } );
		expect( failed.loggerError ).toHaveBeenCalledWith(
			"[cse-project-warmup] private stack",
		);
		expect( ReadReadiness( other ).response.statusCode ).toBe( 202 );
	},
);

it( "exposes no module status on non-opt-in or non-Game servers", () => {
	for ( const plugin of [
		ProjectPluginFor( "Editor" ),
		ProjectPluginFor( "Game", "build", "production" ),
		ProjectPluginFor( "Game", "serve", "development", false ),
	] ) {
		const fake = FakeServer( new EventEmitter() );
		ConfigureServer( plugin, fake.server );
		expect( ReadReadiness( fake ).response.end ).not.toHaveBeenCalled();
	}
} );

it( "accepts only GET at the exact readiness path", () => {
	const fake = FakeServer( new EventEmitter() );
	ConfigureServer( ProjectPluginFor( "Game" ), fake.server );

	const wrongMethod = ReadReadiness( fake, "/__cse/modules-ready", "POST" );
	expect( wrongMethod.response.statusCode ).toBe( 405 );
	expect( wrongMethod.headers.get( "Allow" ) ).toBe( "GET" );
	for ( const path of ["/__cse/modules-ready/other", "/other", ""] ) {
		expect( ReadReadiness( fake, path ).response.end )
			.not.toHaveBeenCalled();
	}
	expect( fake.transformRequest ).not.toHaveBeenCalled();
} );

it(
	"retries a failed module warmup through the owned local server",
	async () => {
		const handlers: Array<(
			request: IncomingMessage, response: ServerResponse,
			next: () => void,
		) => void> = [];
		const httpServer = createHttpServer( ( request, response ) => {
			let index = 0;
			const next = (): void => {
				const middleware = handlers[index++];

				if ( middleware ) {
					middleware( request, response, next );
				}
				else {
					response.statusCode = 404;
					response.end();
				}
			};
			next();
		} );
		const fake = FakeServer( httpServer );
		fake.middlewareUse.mockImplementation( middleware => {
			handlers.push( middleware );
		} );
		let attempts = 0;
		let releaseRetry!: () => void;
		const retryGate = new Promise<void>( resolveGate => {
			releaseRetry = resolveGate;
		} );
		fake.transformRequest.mockImplementation( async () => {
			attempts++;

			if ( attempts === 1 ) {
				throw new Error( "broken import" );
			}
			await retryGate;
			return { code: "" };
		} );
		ConfigureServer( ProjectPluginFor( "Game" ), fake.server );

		try {
			await new Promise<void>( ( resolveListen, rejectListen ) => {
				httpServer.once( "error", rejectListen );
				httpServer.listen( 0, "127.0.0.1", resolveListen );
			} );
			const address = httpServer.address();

			if ( !address || typeof address === "string" ) {
				throw new Error( "HTTP fixture did not bind a TCP port" );
			}
			const base = `http://127.0.0.1:${ address.port }`;
			const statusUrl = base + "/__cse/modules-ready";
			const retryUrl = base + "/__cse/modules-ready/retry";
			await vi.waitFor( async () => {
				const failed = await fetch( statusUrl );
				expect( failed.status ).toBe( 500 );
				expect( await failed.json() ).toEqual( {
					state: "failed", error: "broken import",
				} );
			}, { timeout: 10000, interval: 20 } );

			const wrongMethod = await fetch( retryUrl );
			expect( wrongMethod.status ).toBe( 405 );
			expect( wrongMethod.headers.get( "allow" ) ).toBe( "POST" );

			expect( fake.invalidateAll ).not.toHaveBeenCalled();
			const retry = await fetch( retryUrl, { method: "POST" } );
			expect( fake.invalidateAll ).toHaveBeenCalledOnce();
			expect( retry.status ).toBe( 202 );
			expect( await retry.json() ).toEqual( { state: "preparing" } );
			const duplicate = await fetch( retryUrl, { method: "POST" } );
			expect( duplicate.status ).toBe( 409 );
			expect( await duplicate.json() ).toEqual( { state: "preparing" } );

			releaseRetry();
			await vi.waitFor( async () => {
				const ready = await fetch( statusUrl );
				expect( ready.status ).toBe( 200 );
				expect( await ready.json() ).toEqual( { state: "ready" } );
			}, { timeout: 10000, interval: 50 } );
			expect( attempts ).toBeGreaterThan( 1 );
		}
		finally {
			releaseRetry();
			await new Promise<void>( resolveClose => {
				httpServer.close( () => resolveClose() );
			} );
		}
	},
	30000,
);

it(
	"serves module readiness over an actual HTTP listener",
	async () => {
		const handlers: Array<(
			request: IncomingMessage, response: ServerResponse,
			next: () => void,
		) => void> = [];
		const httpServer = createHttpServer( ( request, response ) => {
			let index = 0;
			const next = (): void => {
				const middleware = handlers[index++];

				if ( middleware ) {
					middleware( request, response, next );
				}
				else {
					response.statusCode = 404;
					response.end();
				}
			};
			next();
		} );
		const fake = FakeServer( httpServer );
		fake.middlewareUse.mockImplementation( middleware => {
			handlers.push( middleware );
		} );
		let releaseWarmup!: () => void;
		const gate = new Promise<void>( resolveGate => {
			releaseWarmup = resolveGate;
		} );
		fake.transformRequest.mockImplementation( async () => {
			await gate;
			return { code: "" };
		} );
		ConfigureServer( ProjectPluginFor( "Game" ), fake.server );

		try {
			await new Promise<void>( ( resolveListen, rejectListen ) => {
				httpServer.once( "error", rejectListen );
				httpServer.listen( 0, "127.0.0.1", resolveListen );
			} );
			const address = httpServer.address();

			if ( !address || typeof address === "string" ) {
				throw new Error( "HTTP fixture did not bind a TCP port" );
			}
			const url =
				`http://127.0.0.1:${ address.port }/__cse/modules-ready`;
			const pending = await fetch( url );
			expect( pending.status ).toBe( 202 );
			expect( pending.headers.get( "cache-control" ) ).toBe( "no-store" );
			expect( await pending.json() ).toEqual( { state: "preparing" } );

			releaseWarmup();
			await vi.waitFor( async () => {
				const ready = await fetch( url );
				expect( ready.status ).toBe( 200 );
				expect( ready.headers.get( "content-type" ) ).toContain(
					"application/json",
				);
				expect( await ready.json() ).toEqual( { state: "ready" } );
			}, { timeout: 10000, interval: 50 } );

			const wrongMethod = await fetch( url, { method: "POST" } );
			expect( wrongMethod.status ).toBe( 405 );
			expect( wrongMethod.headers.get( "allow" ) ).toBe( "GET" );
		}
		finally {
			releaseWarmup();
			await new Promise<void>( resolveClose => {
				httpServer.close( () => resolveClose() );
			} );
		}
	},
	30000,
);

it(
	"retries with a fresh static graph before a watcher event",
	async () => {
		sandbox = mkdtempSync( join( tmpdir(), "cse-warmup-retry-graph-" ) );
		const entry = join( sandbox, "entry.ts" );
		const bridge = join( sandbox, "bridge.ts" );
		const invalid = join( sandbox, "invalid.ts" );
		marker = "__CSE_RETRY_GRAPH_EXECUTED__";
		Reflect.deleteProperty( globalThis, marker );
		writeFileSync( entry, "export { value } from './bridge.ts';" );
		writeFileSync( bridge, "export { value } from './invalid.ts';" );
		writeFileSync( invalid, "export { value } from './missing.ts';" );
		const server = await createServer( {
			configFile: false, root: sandbox, logLevel: "silent",
			server: {
				host: "127.0.0.1", port: 0, hmr: false,
				preTransformRequests: false,
				// Model the interval before the filesystem change reaches Vite.
				watch: null,
			},
		} );

		try {
			await server.listen( 0 );
			await expect( WarmupProjectFiles( server, [entry] ) )
				.rejects.toThrow( /missing\.ts/ );
			const graph = server.environments.client.moduleGraph;
			const cached = await graph.getModuleByUrl( "/bridge.ts" );
			expect( cached?.transformResult?.code ).toContain( "invalid.ts" );

			writeFileSync(
				bridge,
				"globalThis." + marker + " = true; export const value = 42;",
			);
			expect( cached?.transformResult?.code ).toContain( "invalid.ts" );
			// Retry must read the corrected graph even without a watcher event.
			await expect( WarmupProjectFiles( server, [entry], true ) )
				.resolves.toBeUndefined();
			expect( cached?.transformResult?.code ).toContain( "42" );
			expect( cached?.transformResult?.code ).not.toContain(
				"invalid.ts",
			);
			expect( Reflect.get( globalThis, marker ) ).toBeUndefined();
		}
		finally {
			await server.close();
		}
	},
	30000,
);
