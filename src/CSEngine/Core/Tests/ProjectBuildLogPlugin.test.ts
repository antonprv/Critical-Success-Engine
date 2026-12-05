// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { spawn } from "node:child_process";
import {
	existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, createLogger } from "vite";
import { expect, it, vi } from "vitest";
import { ProjectBuildLogPlugin } from "../BuildTools/ProjectBuildLogPlugin.ts";
import { WriteManagedBuildLog } from "../BuildTools/ManagedBuildLog.ts";

it(
	"records Vite failures and recovery beside managed diagnostics",
	async () => {
		const root = mkdtempSync( join( tmpdir(), "cse-bundle-log-" ) );
		const project = join( root, "Game.cseproject" );
		const entry = join( root, "index.ts" );
		const log = ( name = "Build.log" ) => join(
			root,
			"Saved",
			"Logs",
			name,
		);
		const logger = createLogger( "silent" );
		const warn = vi.spyOn( logger, "warn" );
		const run = ( failOutput = false ) => build( {
			root, configFile: false, customLogger: logger,
			build: { lib: { entry, formats: ["es"], fileName: "game" } },
			plugins: [
				ProjectBuildLogPlugin( root, project ),
				{
					name: "test-diagnostics",
					buildStart() {
						this.warn( "fixture warning" );
					},
					generateBundle() {
						if ( failOutput ) {
							this.error(
								"fixture output failure",
							);
						}
					},
				},
			],
		} );

		try {
			WriteManagedBuildLog( root, "Game.csproj", "managed ready", null );
			writeFileSync( entry, "export const value = ;" );
			await expect( run() ).rejects.toThrow();
			const failed = readFileSync( log(), "utf8" );
			expect( failed ).toContain( "Vite build failed" );
			expect( failed ).toContain( "index.ts" );
			expect( readFileSync( log( "Build.1.log" ), "utf8" ) )
				.toContain( "managed ready" );
			writeFileSync( entry, "export const value = 42;" );
			await run();
			expect( readFileSync( log(), "utf8" ) )
				.toContain( "Vite build succeeded" );
			expect( readFileSync( log(), "utf8" ) )
				.toContain( "fixture warning" );
			expect(
				warn.mock.calls.some(
					( [message] ) => message.includes( "fixture warning" ),
				),
			).toBe( true );
			expect( readFileSync( log( "Build.1.log" ), "utf8" ) )
				.toBe( failed );
			expect( readFileSync( log( "Build.2.log" ), "utf8" ) )
				.toContain( "managed ready" );
			expect( existsSync( log( "Build.3.log" ) ) ).toBe( false );
			await expect( run( true ) ).rejects
				.toThrow( "fixture output failure" );
			expect( readFileSync( log(), "utf8" ) )
				.toContain( "Vite build failed" );
			expect( readFileSync( log(), "utf8" ) )
				.toContain( "Output did not complete" );
		}
		finally {
			rmSync( root, { recursive: true, force: true } );
		}
	},
);

it( "serializes processes and releases a crashed build log owner", async () => {
	const root = mkdtempSync( join( tmpdir(), "cse-build-log-owners-" ) );
	const logs = join( root, "Saved", "Logs" );
	mkdirSync( logs, { recursive: true } );
	const children: ReturnType<typeof spawn>[] = [];
	const completions: Promise<number | null>[] = [];
	const start = ( script: string, ...args: string[] ) => {
		const child = spawn( process.execPath, [
			"--experimental-transform-types", "--input-type=module", "-e",
			script, ...args,
		], { stdio: ["ignore", "pipe", "pipe"] } );
		children.push( child );
		const exit = new Promise<number | null>( resolve => {
			child.once( "close", resolve );
		} );
		completions.push( exit );
		let output = "";
		child.stdout.on( "data", ( chunk: Buffer ) => {
			output += chunk;
		} );
		return { child, exit, output: () => output };
	};
	const holder = start( `
		import { DatabaseSync } from 'node:sqlite';
		const lock = new DatabaseSync(process.argv[1]);
		lock.exec('BEGIN IMMEDIATE');
		console.log('locked');
		setInterval(() => {}, 1000);
	`, join( logs, ".build-log-lock.sqlite" ) );

	try {
		await vi.waitFor(
			() => expect( holder.output() ).toContain( "locked" ),
		);
		const source = new URL(
			"../BuildTools/ManagedBuildLog.ts",
			import.meta.url,
		);
		const messages = ["managed A", "managed B", "managed C"];
		const writers = messages.map( message => start( `
			const { WriteManagedBuildLog } = await import(process.argv[1]);
			console.log('writing');
			const [, root, message] = process.argv.slice(1);
			WriteManagedBuildLog(root, 'Game.csproj', message, null);
		`, source.href, root, message ) );
		await vi.waitFor( () => {
			for ( const writer of writers ) {
				expect( writer.output() ).toContain( "writing" );
			}
		} );
		expect( existsSync( join( logs, "Build.log" ) ) ).toBe( false );
		holder.child.kill();
		await holder.exit;
		expect( await Promise.all( writers.map( writer => writer.exit ) ) )
			.toEqual( [0, 0, 0] );
		const written = ["Build.log", "Build.1.log", "Build.2.log"].map(
			file => {
				const record: { Message: string; } = JSON.parse(
					readFileSync( join( logs, file ), "utf8" ),
				);

				return record.Message;
			},
		);
		expect( written.sort() ).toEqual( messages );
		// Only three generations survive, including concurrent completions.
		expect( existsSync( join( logs, "Build.3.log" ) ) ).toBe( false );
	}
	finally {
		for ( const child of children ) {
			if ( child.exitCode === null
				&& child.signalCode === null ) {
				child.kill();
			}
		}
		await Promise.all( completions );
		rmSync( root, { recursive: true, force: true } );
	}
} );
