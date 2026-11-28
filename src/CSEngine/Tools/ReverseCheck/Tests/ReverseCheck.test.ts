// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it, vi } from "vitest";
import { Files, Inspect, IsEngineAssembly, IsOwnAssembly, OwnNames, Problems, type FReverseCheckFindings } from "../Source/Check.ts";
import { Main, Report, SourceRoots } from "../Source/Cli.ts";
import { ReadJsEvidence, ReadManagedEvidence } from "../Source/Evidence.ts";
import { Rea, ReaScript, RunRea } from "../Source/Rea.ts";
import { WasmDataSegments, WebcilPayload, WebcilToPe } from "../Source/Webcil.ts";

const sandbox = mkdtempSync( join( tmpdir(), "cse-reverse-test-" ) );

afterAll( () => rmSync( sandbox, { recursive: true, force: true } ) );

/** A Webcil payload: one section of `data` at RVA 0x2000, the CLI header at 0x2008. */
function Webcil( data: number[] ): Uint8Array {
	const bytes = new Uint8Array( 28 + 16 + data.length );
	const view = new DataView( bytes.buffer );

	bytes.set( [..."WbIL"].map( ( c ) => c.charCodeAt( 0 ) ) );
	view.setUint16( 8, 1, true );
	view.setUint32( 12, 0x2008, true );
	view.setUint32( 16, 0x48, true );
	view.setUint32( 20, 0x2040, true );
	view.setUint32( 24, 0x1c, true );
	view.setUint32( 28, data.length, true ); // VirtualSize
	view.setUint32( 32, 0x2000, true );
	view.setUint32( 36, data.length, true );
	view.setUint32( 40, 44, true ); // PointerToRawData
	bytes.set( data, 44 );
	return bytes;
}

const Leb = ( value: number ): number[] => {
	const out: number[] = [];
	let left = value;

	do {
		out.push( ( left & 0x7f ) | ( left > 0x7f ? 0x80 : 0 ) );
		left >>= 7;
	} while ( left > 0 );
	return out;
};

/** A WebAssembly module with a type section, then a data section of an active, a passive and an indexed segment. */
function Module( payload: Uint8Array ): Uint8Array {
	const segments = [
		[0, 0x41, 0, 0x0b, ...Leb( 4 ), 1, 2, 3, 4],
		[1, ...Leb( payload.length ), ...payload],
		[2, 0, 0x41, 8, 0x0b, ...Leb( 1 ), 9],
	];
	const data = [3, ...segments.flat()];
	const types = [1, 0x60, 0, 0];

	return Uint8Array.from( [0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 1, ...Leb( types.length ), ...types, 11, ...Leb( data.length ), ...data] );
}

describe( "Webcil", () => {
	const payload = Webcil( Array.from( { length: 300 }, ( _, i ) => i & 0xff ) );

	it( "finds the payload in a module's data segments, gzipped or not", () => {
		const module = Module( payload );

		expect( WasmDataSegments( module ).map( ( segment ) => segment.length ) ).toEqual( [4, payload.length, 1] );
		expect( WebcilPayload( module ) ).toEqual( payload );
		expect( WebcilPayload( gzipSync( module ) ) ).toEqual( payload );
		expect( WebcilPayload( payload ) ).toBe( payload );
		expect( () => WasmDataSegments( new Uint8Array( 4 ) ) ).toThrow( "not a WebAssembly module" );
		expect( () => WebcilPayload( Module( new Uint8Array( 8 ) ) ) ).toThrow( "no Webcil payload" );
	} );

	it( "becomes a PE file with its section, CLI header and debug directory", () => {
		const pe = WebcilToPe( Module( payload ) );
		const view = new DataView( pe.buffer );
		const optional = 0x98;

		expect( String.fromCharCode( pe[0]!, pe[1]! ) ).toBe( "MZ" );
		expect( view.getUint32( 0x3c, true ) ).toBe( 0x80 );
		expect( view.getUint32( 0x80, true ) ).toBe( 0x4550 );
		expect( view.getUint16( 0x86, true ) ).toBe( 1 );
		expect( view.getUint16( optional, true ) ).toBe( 0x10b );
		expect( [view.getUint32( optional + 96 + 14 * 8, true ), view.getUint32( optional + 96 + 14 * 8 + 4, true )] ).toEqual( [0x2008, 0x48] );
		expect( view.getUint32( optional + 96 + 6 * 8, true ) ).toBe( 0x2040 );
		const table = optional + 0xe0;

		expect( String.fromCharCode( ...pe.subarray( table, table + 6 ) ) ).toBe( ".text0" );
		expect( view.getUint32( table + 12, true ) ).toBe( 0x2000 );
		const raw = view.getUint32( table + 20, true );

		expect( raw % 0x200 ).toBe( 0 );
		expect( [...pe.subarray( raw, raw + 4 )] ).toEqual( [0, 1, 2, 3] );
		expect( pe.length % 0x200 ).toBe( 0 );
	} );
} );

describe( "reading REA's Evidence", () => {
	it( "takes the scripts, their maps, the declared and the property names", () => {
		const evidence = { normalized_result: { graph: { nodes: [
			{ kind: "javascript-asset", observations: [
				{ label: "assets/a.js", source_map_reference: null },
				{ label: "assets/b.js", source_map_reference: { url: "b.js.map" } },
				{ label: "assets/c.js" },
			] },
			{ kind: "function", properties: { name: "CsrWorkerScene" } },
			{ kind: "function", properties: { name: null }, label: null },
			{ kind: "function", properties: { name: "FoldExcess" }, identity: { role_key: "callable:callable:method:1:2" } },
			{ kind: "function", properties: { name: "Tracker" }, identity: {} },
			{ kind: "javascript-asset" },
			{ kind: "binding", label: "frame", properties: {} },
			{ kind: "parameter", label: "" },
			{ kind: "property-slot", label: "Tick" },
			{ kind: "property-slot", properties: { name: "Draw" } },
			{ kind: "property-slot" },
			{ kind: "static-import", imported_name: "Helper", local_name: "a" },
			{ kind: "export", exported_name: "DevConsole", nested: [null, 3, "x"] },
		] } } };
		const js = ReadJsEvidence( evidence );

		expect( [...js.Files].sort() ).toEqual( ["assets/a.js", "assets/b.js", "assets/c.js"] );
		expect( js.SourceMaps ).toEqual( ["assets/b.js"] );
		expect( [...js.Declared].sort() ).toEqual( ["CsrWorkerScene", "Tracker", "frame"] );
		expect( [...js.Properties].sort() ).toEqual( ["Draw", "FoldExcess", "Tick"] );
		expect( [...js.Exports].sort() ).toEqual( ["DevConsole", "Helper"] );
	} );

	it( "takes each method's type, name and IL", () => {
		expect( ReadManagedEvidence( { normalized_result: { methods: [
			{ declaring_type: "CseGameEntry", name: "Main", body: { il_size: 0 } },
			{ declaring_type: "Player", name: "Update", body: { il_size: 120 } },
			{ name: "Extern", body: null },
		] } } ) ).toEqual( [
			{ Type: "CseGameEntry", Name: "Main", IlBytes: 0 },
			{ Type: "Player", Name: "Update", IlBytes: 120 },
			{ Type: "", Name: "Extern", IlBytes: 0 },
		] );
		expect( ReadManagedEvidence( { normalized_result: { methods: [{ body: {} }] } } )[0] ).toEqual( { Type: "", Name: "", IlBytes: 0 } );
	} );
} );

describe( "the check", () => {
	it( "knows the engine's own names from its sources", async () => {
		const root = join( sandbox, "sources" );

		mkdirSync( join( root, "Source" ), { recursive: true } );
		mkdirSync( join( root, "node_modules" ), { recursive: true } );
		mkdirSync( join( root, "Tests" ), { recursive: true } );
		writeFileSync( join( root, "Source", "A.ts" ), "export class CsrWorkerScene {}\nfunction Short() {}\nexport function SummarizeFrames() {}\nenum TraceKind {}\ninterface Lower {}" );
		writeFileSync( join( root, "Source", "B.vue" ), "<script>class WinTimingView {}</script>" );
		writeFileSync( join( root, "Source", "C.d.ts" ), "declare class DeclaredOnly {}" );
		writeFileSync( join( root, "node_modules", "D.ts" ), "class Dependency {}" );
		writeFileSync( join( root, "Tests", "E.test.ts" ), "class TestHelper {}" );
		expect( [...await OwnNames( [root] )].sort() ).toEqual( ["CsrWorkerScene", "SummarizeFrames", "TraceKind", "WinTimingView"] );
		expect( await Files( root, ( name ) => name === "node_modules" ) ).toEqual( expect.arrayContaining( ["Source/A.ts", "Tests/E.test.ts"] ) );
		expect( SourceRoots( "/engine" ).map( ( path ) => path.replace( /\\/gu, "/" ) ) ).toEqual( ["/engine/Core/Source", "/engine/Modules", "/engine/Programs"] );
	} );

	it( "tells the engine's and the game's assemblies from the runtime's", () => {
		expect( IsOwnAssembly( "scripts-wasm/_framework/GamesSample.wasm.gz" ) ).toBe( true );
		expect( IsOwnAssembly( "physics-wasm/_framework/CSPhysics.wasm" ) ).toBe( true );
		expect( IsEngineAssembly( "scripts-wasm/_framework/CSEngine.DI.wasm.gz" ) && IsEngineAssembly( "p/_framework/PhysicsBridge.wasm.gz" ) ).toBe( true );
		expect( IsEngineAssembly( "scripts-wasm/_framework/GamesSample.wasm.gz" ) ).toBe( false );
		for ( const file of ["scripts-wasm/_framework/System.Linq.wasm.gz", "x/_framework/dotnet.native.wasm.gz", "x/_framework/aot-instances.wasm.gz", "assets/a.wasm", "x/_framework/Microsoft.Win32.wasm"] ) {
			expect( IsOwnAssembly( file ), file ).toBe( false );
		}
	} );

	it( "inspects a build: its files, REA's JavaScript analysis and each assembly", async () => {
		const build = join( sandbox, "build" );

		mkdirSync( join( build, "assets" ), { recursive: true } );
		mkdirSync( join( build, "scripts-wasm", "_framework" ), { recursive: true } );
		writeFileSync( join( build, "assets", "CsrWorkerScene-1a2b3c4d.js" ), "x();\n//# source" + "MappingURL=a.js.map" );
		writeFileSync( join( build, "assets", "1a2b.js" ), "y();" );
		mkdirSync( join( build, "data" ), { recursive: true } );
		writeFileSync( join( build, "data", "CsrWorkerScene.csedata" ), "{}" );
		writeFileSync( join( build, "assets", "1a2b.js.map" ), "{}" );
		writeFileSync( join( build, "scripts-wasm", "_framework", "Game.wasm.gz" ), gzipSync( Module( Webcil( [1, 2, 3] ) ) ) );
		writeFileSync( join( build, "scripts-wasm", "_framework", "System.Linq.wasm.gz" ), "" );
		const run = vi.fn( async ( args: string[], stdout: string ) => {
			writeFileSync( stdout, JSON.stringify( args[0] === "analyze-javascript-application"
				? { normalized_result: { nodes: [
					{ kind: "javascript-asset", observations: [{ label: "assets/CsrWorkerScene-1a2b3c4d.js", source_map_reference: { url: "a.js.map" } }] },
					{ kind: "function", properties: { name: "CsrWorkerScene" } },
					{ kind: "function", properties: { name: "e" } },
					{ kind: "x", exported_name: "SummarizeFrames" },
				] } }
				: { normalized_result: { methods: [{ name: "Main", body: { il_size: 0 } }, { name: "Update", body: { il_size: 12 } }] } } ) );
			return 0;
		} );
		const findings = await Inspect( build, new Set( ["CsrWorkerScene", "SummarizeFrames"] ), run );

		expect( run.mock.calls.map( ( [args] ) => args[0] ) ).toEqual( ["analyze-javascript-application", "inspect-managed-members"] );
		expect( findings ).toMatchObject( {
			MapFiles: ["assets/1a2b.js.map"],
			MapComments: ["assets/CsrWorkerScene-1a2b3c4d.js"],
			ScriptsWithMaps: ["assets/CsrWorkerScene-1a2b3c4d.js"],
			NamedFiles: ["assets/CsrWorkerScene-1a2b3c4d.js"],
			Declared: ["CsrWorkerScene"],
			Exported: ["SummarizeFrames"],
			Assemblies: [{ Name: "scripts-wasm/_framework/Game.wasm.gz", Methods: 2, WithIl: 1, Engine: false }],
		} );
		expect( Problems( findings ) ).toHaveLength( 6 );
		await expect( Inspect( build, new Set(), async ( _, stdout ) => {
			writeFileSync( stdout, "no" );
			return 3;
		} ) ).rejects.toThrow( "rea analyze-javascript-application failed (3): no" );
	} );

	const Clean = ( build = "C:/b" ): FReverseCheckFindings => ( {
		Build: build, MapFiles: [], MapComments: [], ScriptsWithMaps: [], NamedFiles: [], Declared: [], Exported: ["Draw"],
		Assemblies: [{ Name: "Game.wasm", Methods: 3, WithIl: 0, Engine: false }, { Name: "CSEngine.DI.wasm", Methods: 4, WithIl: 2, Engine: true }],
	} );

	it( "passes a hardened build that gives nothing back, a readable one that does", () => {
		expect( Problems( Clean() ) ).toEqual( [] );
		const many = { ...Clean(), Declared: Array.from( { length: 14 }, ( _, i ) => `Name${ i }` ) };

		expect( Problems( many )[0] ).toMatch( /^the engine's names REA read off declarations \(14\): Name0, .*, Name11, \.\.\.$/u );
		const hardened = Report( Clean(), false );

		expect( hardened.Passed ).toBe( true );
		expect( hardened.Lines ).toEqual( [
			"== C:/b", "   exports that keep the engine's names: 1 (question 54)", "   Game.wasm: 0 of 3 methods with IL",
			"   CSEngine.DI.wasm: 2 of 4 methods with IL (the engine's, for the interpreter: question 55)", "   nothing to reverse engineer",
		] );
		expect( Report( many, false ) ).toMatchObject( { Passed: false } );
		expect( Report( many, false ).Lines.at( -1 ) ).toBe( "   FAILED: the build gives code back" );
		expect( Report( many, true ).Lines.at( -1 ) ).toBe( "   readable, as a Dev build is" );
		expect( Report( Clean(), true ).Lines.at( -1 ) ).toBe( "   FAILED: the check sees nothing in a readable build" );
	} );

	it( "runs from the command line over every build given", async () => {
		const lines: string[] = [];
		const inspect = vi.fn( async ( build: string ) => ( build.endsWith( "bad" ) ? { ...Clean( build ), MapFiles: ["x.map"] } : Clean( build ) ) );
		const names = vi.fn( async ( _roots: readonly string[] ) => new Set<string>() );

		expect( await Main( [], ( line ) => lines.push( line ) ) ).toBe( 2 );
		expect( lines ).toEqual( ["usage: pnpm check <build folder>... [--readable]"] );
		expect( await Main( ["good"], ( line ) => lines.push( line ), inspect, names ) ).toBe( 0 );
		expect( await Main( ["good", "bad"], ( line ) => lines.push( line ), inspect, names ) ).toBe( 1 );
		expect( await Main( ["bad", "--readable"], ( line ) => lines.push( line ), inspect, names ) ).toBe( 0 );
		expect( names.mock.calls[0]![0].at( -1 ) ).toMatch( /Programs$/u );
	} );
} );

describe( "REA itself", () => {
	it( "is the package's command line, and analyzes a small build for real", async () => {
		expect( ReaScript() ).toMatch( /rea-agents[\\/]scripts[\\/]rea\.mjs$/u );
		const build = join( sandbox, "real" );

		mkdirSync( build, { recursive: true } );
		writeFileSync( join( build, "index.js" ), "export function SummarizeFrames( frames ) { return frames.length; }\n" );
		const evidence = await Rea( ["analyze-javascript-application", build, "--integrity-policy", "record-and-continue"], join( sandbox, "real.json" ) );

		expect( [...ReadJsEvidence( evidence ).Declared] ).toContain( "SummarizeFrames" );
		// a command it doesn't have: a failure, not a crash
		await expect( Rea( ["no-such-command"], join( sandbox, "bad.json" ) ) ).rejects.toThrow( "rea no-such-command failed" );
		await expect( RunRea( ["--version"], join( sandbox, "version.txt" ) ) ).resolves.toBe( 0 );
		// a process killed (no exit code), or one that couldn't start
		const { EventEmitter } = await import( "node:events" );
		const { PassThrough } = await import( "node:stream" );
		const child = () => Object.assign( new EventEmitter(), { stdout: new PassThrough() } );
		const killed = child();
		const run = RunRea( [], join( sandbox, "killed.txt" ), ( () => killed ) as never );

		killed.stdout.end();
		killed.emit( "close", null );
		await expect( run ).resolves.toBe( 1 );
		const broken = child();
		const failing = RunRea( [], join( sandbox, "broken.txt" ), ( () => broken ) as never );

		broken.emit( "error", new Error( "no node" ) );
		await expect( failing ).rejects.toThrow( "no node" );
	} );
} );
