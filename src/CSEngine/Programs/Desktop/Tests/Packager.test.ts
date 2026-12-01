// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	BuilderConfig, ElectronChecksums, ElectronVersion, ImportElectronBuilder, MimeTypeOf, PackageApp, PackageInWsl, PackagePlatformOf,
	PackagedModuleRoots, ResolveRuntimePackage, RuntimePackageError, UnpackedAsarPath, WslPath, type Builder,
} from "../Source/Main/Packager";

let sandbox = "";
let app = "";
beforeEach( () => {
	sandbox = mkdtempSync( join( tmpdir(), "cse-package-" ) );
	app = join( sandbox, "App" );
	mkdirSync( app );
	writeFileSync( join( app, "package.json" ), JSON.stringify( { name: "moon", main: "electron-main.cjs" } ) );
} );
afterEach( () => rmSync( sandbox, { recursive: true, force: true } ) );

/** Stands in for electron-builder: makes what it would (the .exe, its working folders) and says what it made. */
function FakeBuilder( made: ( output: string ) => string[] = ( output ) => [ join( output, "Moon.exe" ) ] ) {
	const calls: Parameters<Builder>[0][] = [];
	const builder: Builder = async ( options ) => {
		calls.push( options );
		const output = ( options.config["directories"] as { output: string; } ).output;
		mkdirSync( join( output, options.linux ? "linux-unpacked" : "win-unpacked" ), { recursive: true } );
		writeFileSync( join( output, "builder-debug.yml" ), "" );
		writeFileSync( join( output, "builder-effective-config.yaml" ), "" );
		const artifacts = made( output );
		for ( const artifact of artifacts ) writeFileSync( artifact, "" );
		return artifacts;
	};
	return { builder, calls };
}

describe( "PackageApp: a program as a Windows executable", () => {
	it( "packages the folder with the tools' Electron, leaving only the executable in the output", async () => {
		const output = join( sandbox, "Binaries", "Windows", "Prod" );
		const { builder, calls } = FakeBuilder();
		const exe = await PackageApp( { App: app, Output: output, Name: "Moon", Id: "com.criticalsuccess.moon", Platform: "win32" }, builder );
		expect( exe ).toBe( join( output, "Moon.exe" ) );
		expect( calls[0]!.projectDir ).toBe( app );
		expect( calls[0]!.win ).toEqual( [ "portable" ] );
		expect( existsSync( join( output, "win-unpacked" ) ) ).toBe( false );
		expect( existsSync( join( output, "builder-debug.yml" ) ) ).toBe( false );
		expect( existsSync( join( output, "builder-effective-config.yaml" ) ) ).toBe( false );
	} );

	it( "turns Electron's asar support off while electron-builder works (in the project browser it read Electron's own archive as a folder)", async () => {
		const asar = process as { noAsar?: boolean | undefined; };
		const seen: ( boolean | undefined )[] = [];
		const { builder } = FakeBuilder();
		await PackageApp( { App: app, Output: join( sandbox, "A" ), Name: "Moon", Id: "x", Platform: "win32" }, async ( options ) => {
			seen.push( asar.noAsar );
			return builder( options );
		} );
		expect( [ seen, asar.noAsar ] ).toEqual( [ [ true ], undefined ] );
		// a failure puts it back too
		await expect( PackageApp( { App: app, Output: join( sandbox, "B" ), Name: "Moon", Id: "x", Platform: "win32" }, async () => Promise.reject( new Error( "no disk" ) ) ) ).rejects.toThrow( "no disk" );
		expect( asar.noAsar ).toBeUndefined();
	} );

	it( "can make a folder instead, and says when there is nothing to package or no executable came out", async () => {
		const output = join( sandbox, "Out" );
		const windows = { App: app, Output: output, Name: "Moon", Id: "x", Platform: "win32" } as const;
		expect( await PackageApp( { ...windows, Target: "dir" }, FakeBuilder().builder ) ).toBe( join( output, "win-unpacked", "Moon.exe" ) );
		await expect( PackageApp( { ...windows, App: sandbox }, FakeBuilder().builder ) ).rejects.toThrow( /has no package.json/ );
		await expect( PackageApp( windows, FakeBuilder( () => [] ).builder ) ).rejects.toThrow( "made no .exe (it made: nothing)" );
		await expect( PackageApp( windows, FakeBuilder( ( o ) => [ join( o, "a.blockmap" ) ] ).builder ) ).rejects.toThrow( /it made: .*a\.blockmap/ );
	} );

	it( "configures electron-builder: the tools' Electron, two locales, a named portable exe, icon and file types when given", () => {
		const plain = BuilderConfig( { App: app, Output: "/out", Name: "Moon", Id: "com.criticalsuccess.moon" } );
		expect( plain ).toMatchObject( {
			appId: "com.criticalsuccess.moon", productName: "Moon", electronVersion: ElectronVersion(), directories: { output: "/out" },
			npmRebuild: false, asar: true, electronLanguages: [ "en-US", "ru" ], extraMetadata: { version: "1.0.0" }, portable: { artifactName: "${productName}.exe" },
		} );
		expect( plain["fileAssociations"] ).toBeUndefined();
		expect(BuilderConfig({ App: app, Output: "/out", Name: "Moon", Id: "x", RuntimeModules: "/tools/node_modules" })["extraResources"])
			.toEqual([{ from: "/tools/node_modules", to: "app.asar.unpacked/node_modules", filter: ["**/*"] }]);
		// the native physics, loaded and run from files of its own; tools a packaged program carries stay outside the archive
		expect( plain["asarUnpack"] ).toEqual( ["physics-native/**", "profiler/**"] );
		expect( BuilderConfig( { App: app, Output: "/out", Name: "Moon", Id: "x", Unpack: [ "node_modules/**" ] } )["asarUnpack"] )
			.toEqual( [ "physics-native/**", "profiler/**", "node_modules/**" ] );
		expect( plain["win"] ).toEqual( { signAndEditExecutable: process.platform === "win32" } );
		expect( plain["linux"] ).toEqual( { executableName: "Moon", category: "Game" } );
		expect( plain["appImage"] ).toEqual( { artifactName: "${productName}.AppImage" } );
		const full = BuilderConfig( { App: app, Output: "/out", Name: "Tables", Id: "x", Version: "2.1.0", Icon: "/icon.ico", FileTypes: [ { Extension: "cstables", Name: "CSTables", Description: "CSTables table" } ] } );
		expect( full["win"] ).toEqual( { icon: "/icon.ico", signAndEditExecutable: process.platform === "win32" } );
		expect( full["extraMetadata"] ).toEqual( { version: "2.1.0" } );
		expect( full["fileAssociations"] ).toEqual( [ { ext: "cstables", name: "CSTables", description: "CSTables table", mimeType: "application/x-cstables" } ] );
		// a program that opens files is a tool, its .desktop entry names their MIME types; a .png is Linux's icon
		expect( full["linux"] ).toEqual( { executableName: "Tables", category: "Utility", mimeTypes: [ "application/x-cstables" ] } );
		expect( BuilderConfig( { App: app, Output: "/out", Name: "Moon", Id: "x", Icon: "/Moon.PNG" } )["linux"] ).toMatchObject( { icon: "/Moon.PNG" } );
		expect( MimeTypeOf( { Extension: "Map", Name: "", Description: "", MimeType: "text/x-map" } ) ).toBe( "text/x-map" );
		expect( ElectronVersion() ).toMatch( /^\d+\.\d+\.\d+/ );
		const checksums = ElectronChecksums()!;
		expect( Object.keys(checksums) ).toContain(`electron-v${ElectronVersion()}-win32-x64.zip`);
		expect( Object.keys(checksums) ).toContain(`electron-v${ElectronVersion()}-linux-x64.zip`);
		expect( Object.values(checksums).every((hash) => /^[a-f0-9]{64}$/.test(hash)) ).toBe(true);
		expect( plain["electronDownload"] ).toEqual({ force: false, checksums });

	} );

	it( "uses the running Electron when the electron package is missing, and fails without either", async () => {
		vi.resetModules();
		const previous = process.versions.electron;
		vi.doMock( "node:fs", async () => {
			const actual = await vi.importActual<typeof import( "node:fs" )>( "node:fs" );
			return {
				...actual,
				readFileSync: ( path: string, encoding?: BufferEncoding ) => {
					if ( /[/\\]electron[/\\](?:package|checksums)\.json$/.test( path ) ) throw new Error( "ENOENT" );
					return encoding === undefined ? actual.readFileSync( path ) : actual.readFileSync( path, encoding );
				},
			};
		} );
		Object.defineProperty( process.versions, "electron", { value: "44.4.5", configurable: true } );
		const { ElectronVersion: Version, ElectronChecksums: Checksums, BuilderConfig: Config } = await import( "../Source/Main/Packager" );
		expect( Version() ).toBe( "44.4.5" );
		expect( Checksums() ).toBeUndefined();
		expect( Config({ App: app, Output: "/out", Name: "Moon", Id: "x" })["electronDownload"] ).toBeUndefined();
		Object.defineProperty( process.versions, "electron", { value: undefined, configurable: true } );
		expect( () => Version() ).toThrow( "ENOENT" );
		Object.defineProperty( process.versions, "electron", { value: previous, configurable: true } );
		vi.doUnmock( "node:fs" );
	} );
} );

describe( "PackageApp: a program as a Linux executable", () => {
	it( "is one AppImage, named as the program; or a folder with the executable", async () => {
		const output = join( sandbox, "Binaries", "Linux", "Prod" );
		const { builder, calls } = FakeBuilder( ( o ) => [ join( o, "Moon.AppImage" ) ] );
		const linux = { App: app, Output: output, Name: "Moon", Id: "x", Platform: "linux" } as const;
		expect( await PackageApp( linux, builder ) ).toBe( join( output, "Moon.AppImage" ) );
		expect( calls[0]!.linux ).toEqual( [ "AppImage" ] );
		expect( calls[0]!.win ).toBeUndefined();
		expect( existsSync( join( output, "linux-unpacked" ) ) ).toBe( false );
		expect( await PackageApp( { ...linux, Target: "dir" }, builder ) ).toBe( join( output, "linux-unpacked", "Moon" ) );
		expect( calls[1]!.linux ).toEqual( [ "dir" ] );
		await expect( PackageApp( linux, FakeBuilder( ( o ) => [ join( o, "Moon.snap" ) ] ).builder ) ).rejects.toThrow( "made no .AppImage" );
	} );

	it( "packages for this system by default: Windows or Linux, not macOS", () => {
		expect( [ PackagePlatformOf( "win32" ), PackagePlatformOf( "linux" ) ] ).toEqual( [ "win32", "linux" ] );
		expect( () => PackagePlatformOf( "darwin" ) ).toThrow( "Windows and Linux only, not darwin" );
	} );
} );

describe( "PackageInWsl: a Linux program made on Windows", () => {
	it( "uses shared platform icons and keeps an explicit override", () => {
		mkdirSync(join(app, "assets"));
		for (const file of ["EngineIcon.ico", "EngineIcon.png"]) writeFileSync(join(app, "assets", file), "icon");
		const options = { App: app, Output: "/out", Name: "Moon", Id: "x" };
		expect(BuilderConfig(options)["win"]).toMatchObject({ icon: join(app, "assets/EngineIcon.ico") });
		expect(BuilderConfig(options)["linux"]).toMatchObject({ icon: join(app, "assets/EngineIcon.png") });
		expect(BuilderConfig({ ...options, Icon: "/custom.ico" })["win"]).toMatchObject({ icon: "/custom.ico" });
	} );
	it( "sees Windows paths as WSL does", () => {
		expect( WslPath( "C:\\Games\\Moon" ) ).toBe( "/mnt/c/Games/Moon" );
		expect( WslPath( "D:/x" ) ).toBe( "/mnt/d/x" );
		// (a path with no drive stays as it is)
		expect( WslPath( "/home/moon" ) ).toBe( process.platform === "win32" ? "/mnt/c/home/moon" : "/home/moon" );
	} );

	it( "runs electron-builder in WSL on the same files, then leaves only the AppImage", async () => {
		const output = join( sandbox, "Binaries", "Linux", "Test" );
		const scripts: string[] = [];
		const config: unknown[] = [];
		const run = vi.fn( async ( script: string ) => {
			scripts.push( script );
			const file = /--config '([^']+)'/.exec( script )![1]!;
			const settings = JSON.parse(readFileSync(file.replace(/^\/mnt\/([a-z])\//, "$1:/"), "utf8")) as { linux: { icon: string; }; extraResources: { from: string; }[]; };
			expect(settings.linux.icon).toBe("/mnt/c/Icons/EngineIcon.png");
			expect(settings.extraResources[0]!.from).toBe("/mnt/c/Runtime/node_modules");
			config.push( file );
			mkdirSync( join( output, "linux-unpacked" ), { recursive: true } );
			writeFileSync( join( output, "builder-debug.yml" ), "" );
			writeFileSync( join( output, "Moon.AppImage" ), "" );
			return { Code: 0, Output: "" };
		} );
		const appImage = await PackageInWsl( { App: app, Output: output, Name: "Moon", Id: "com.criticalsuccess.moon", Icon: "C:/Icons/EngineIcon.png", RuntimeModules: "C:/Runtime/node_modules" }, run );
		expect( appImage ).toBe( join( output, "Moon.AppImage" ) );
		expect( scripts[0] ).toContain( `--linux AppImage --x64 --projectDir '${ WslPath( app ) }'` );
		expect( scripts[0] ).toContain( "$HOME/.local/node/v24.21.0/bin" );
		expect( [ existsSync( join( output, "linux-unpacked" ) ), existsSync( join( output, "builder-debug.yml" ) ) ] ).toEqual( [ false, false ] );
	} );

	it( "says why it failed: nothing to package, WSL's error, no AppImage", async () => {
		const options = { App: app, Output: join( sandbox, "Out" ), Name: "Moon", Id: "x" };
		await expect( PackageInWsl( { ...options, App: sandbox }, vi.fn() ) ).rejects.toThrow( /has no package.json/ );
		await expect( PackageInWsl( options, async () => ( { Code: 3, Output: "WSL has no Node\n" } ) ) ).rejects.toThrow( "The Linux build in WSL failed (exit code 3):\nWSL has no Node" );
		await expect( PackageInWsl( options, async () => ( { Code: 0, Output: "" } ) ) ).rejects.toThrow( "made no Moon.AppImage" );
	} );
} );

describe( "WSL", () => {
	it( "runs the script on bash's input, keeping the end of what it printed; a WSL that won't start says so", async () => {
		vi.resetModules();
		const { EventEmitter } = await import( "node:events" );
		const scripts: string[] = [];
		const behaviours: ( ( child: InstanceType<typeof EventEmitter> & { stdout: InstanceType<typeof EventEmitter>; stderr: InstanceType<typeof EventEmitter>; } ) => void )[] = [
			( child ) => {
				child.stdout.emit( "data", Buffer.from( "building\n" ) );
				child.stderr.emit( "data", Buffer.from( "no mksquashfs\n" ) );
				child.emit( "exit", 1 );
			},
			( child ) => child.emit( "error", new Error( "ENOENT" ) ),
			( child ) => child.emit( "exit", null ),
		];
		const spawn = vi.fn( ( command: string, args: string[] ) => {
			const child = Object.assign( new EventEmitter(), {
				stdout: new EventEmitter(), stderr: new EventEmitter(),
				stdin: { end: ( script: string ) => scripts.push( script ) },
			} );
			queueMicrotask( () => behaviours.shift()!( child ) );
			expect( [ command, args ] ).toEqual( [ "wsl.exe", [ "--", "bash", "-s" ] ] );
			return child;
		} );
		vi.doMock( "node:child_process", () => ( { spawn } ) );
		const { PackageInWsl: InWsl } = await import( "../Source/Main/Packager" );
		const options = { App: app, Output: join( sandbox, "Out" ), Name: "Moon", Id: "x" };
		await expect( InWsl( options ) ).rejects.toThrow( "(exit code 1):\nbuilding\nno mksquashfs" );
		expect( scripts[0] ).toMatch( /^set -e/ );
		await expect( InWsl( options ) ).rejects.toThrow( "wsl.exe did not start: ENOENT" );
		await expect( InWsl( options ) ).rejects.toThrow( "(exit code -1)" );
		vi.doUnmock( "node:child_process" );
	} );
} );

describe( "electron-builder", () => {
	it( "finds a packaged copy beside the archive, and the real file when Electron resolved through app.asar", () => {
		expect( PackagedModuleRoots() ).toEqual( [] );
		expect( PackagedModuleRoots( "" ) ).toEqual( [] );
		expect( PackagedModuleRoots( join( sandbox, "empty" ) ) ).toEqual( [] );
		const resources = join( sandbox, "resources" );
		const pkg = join( resources, "app.asar.unpacked", "node_modules", "fake-builder" );
		mkdirSync( pkg, { recursive: true } );
		writeFileSync( join( pkg, "package.json" ), JSON.stringify( { name: "fake-builder", main: "index.js" } ) );
		writeFileSync( join( pkg, "index.js" ), "exports.build = () => [];" );
		expect( PackagedModuleRoots( resources ) ).toEqual( [ join( resources, "app.asar.unpacked" ) ] );
		expect( ResolveRuntimePackage( "fake-builder", PackagedModuleRoots( resources ) ) ).toBe( join( pkg, "index.js" ) );
		expect( ResolveRuntimePackage( "electron-builder" ) ).toContain( `${ join( "electron-builder" ) }` );
		expect( () => ResolveRuntimePackage( "no-such-cse-package", [] ) ).toThrow( /Cannot find|Cannot resolve/ );
		expect( RuntimePackageError( "electron-builder", new Error( "no disk" ) ).message ).toBe( "no disk" );
		expect( RuntimePackageError( "electron-builder", undefined ).message ).toBe( "Cannot find package 'electron-builder'" );
		const archived = join( sandbox, "app.asar", "node_modules", "p", "index.js" );
		const unpacked = join( sandbox, "app.asar.unpacked", "node_modules", "p", "index.js" );
		mkdirSync( join( sandbox, "app.asar.unpacked", "node_modules", "p" ), { recursive: true } );
		writeFileSync( unpacked, "exports.ok = 1;" );
		expect( UnpackedAsarPath( archived ) ).toBe( unpacked );
		expect( UnpackedAsarPath( join( sandbox, "plain.js" ) ) ).toBe( join( sandbox, "plain.js" ) );
		expect( UnpackedAsarPath( join( sandbox, "app.asar", "missing.js" ) ) ).toBe( join( sandbox, "app.asar", "missing.js" ) );
	} );

	it( "loads electron-builder from the unpacked copy when Node cannot see the package name from inside the archive", async () => {
		const build = vi.fn( async () => [] );
		const load = vi.fn<( specifier: string ) => Promise<{ build: Builder; }>>()
			.mockRejectedValueOnce( new Error( "Cannot find package 'electron-builder'" ) )
			.mockResolvedValueOnce( { build } );
		expect( await ImportElectronBuilder( load, () => join( sandbox, "electron-builder", "index.js" ) ) ).toEqual( { build } );
		expect( load.mock.calls[1]![0] ).toBe( pathToFileURL( join( sandbox, "electron-builder", "index.js" ) ).href );
		const missing = vi.fn<( specifier: string ) => Promise<{ build: Builder; }>>()
			.mockRejectedValue( new Error( "Cannot find package 'electron-builder'" ) );
		await expect( ImportElectronBuilder( missing, () => { throw new Error( "no copy" ); } ) ).rejects.toThrow( "Cannot find package 'electron-builder'" );
	} );

	it( "is imported only when packaging, and given the options as they are", async () => {
		vi.resetModules();
		const build = vi.fn( async () => [ join( sandbox, "Out", "Moon.exe" ), join( sandbox, "Out", "Moon.AppImage" ) ] );
		vi.doMock( "electron-builder", () => ( { build } ) );
		const { PackageApp: Package } = await import( "../Source/Main/Packager" );
		// for the system the tests run on
		const windows = process.platform === "win32";
		expect( await Package( { App: app, Output: join( sandbox, "Out" ), Name: "Moon", Id: "x" } ) ).toBe( join( sandbox, "Out", windows ? "Moon.exe" : "Moon.AppImage" ) );
		expect( build ).toHaveBeenCalledWith( expect.objectContaining( windows ? { projectDir: app, win: [ "portable" ] } : { projectDir: app, linux: [ "AppImage" ] } ) );
		vi.doUnmock( "electron-builder" );
	} );
} );

describe( "the project runner's packaging by default", () => {
	it( "uses PackageApp (electron-builder) when nothing else is given", async () => {
		vi.resetModules();
		const packageApp = vi.fn( async () => "/out/Moon.exe" );
		const packageInWsl = vi.fn( async () => "/out/Moon.AppImage" );
		vi.doMock( "../Source/Main/Packager", () => ( { PackageApp: packageApp, PackageInWsl: packageInWsl } ) );
		const { ProjectRunner } = await import( "../Source/Main/ProjectRunner" );
		const file = join( sandbox, "Moon", "Moon.cseproject" );
		mkdirSync( join( sandbox, "Moon" ) );
		writeFileSync( file, "{}" );
		const spawn = vi.fn( ( _command: string, _args: string[], options: { env: Record<string, string>; } ) => {
			const out = options.env["CSE_OUT_DIR"]!;
			mkdirSync( out, { recursive: true } );
			writeFileSync( join( out, "index.html" ), "" );
			const handlers = new Map<string, ( code: number ) => void>();
			queueMicrotask( () => handlers.get( "exit" )!( 0 ) );
			return { stdout: null, stderr: null, once: ( event: string, handler: ( code: number ) => void ) => handlers.set( event, handler ) };
		} );
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn: spawn as never, Platform: "win32" } );
		const result = await runner.Build( file, "Windows", "Prod" );
		expect( result.Executable ).toBe( "/out/Moon.exe" );
		expect( packageApp ).toHaveBeenCalledTimes( 1 );
		// Linux on Windows: in WSL
		await new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn: spawn as never, Platform: "win32" } ).Build( file, "Linux", "Prod" );
		expect( packageInWsl ).toHaveBeenCalledTimes( 1 );
		vi.doUnmock( "../Source/Main/Packager" );
	} );
} );
