// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { PhysicsHostLogShell } from "../Source/Main/PhysicsHostLog";
import { WriteElectronShell } from "../Source/Main/ProjectElectronShell";

describe( "native physics project log", () => {
	it( "the parent posts a physics record with its own session", () => {
		const host = "ab".repeat( 32 );
		const browser = "cd".repeat( 32 );
		const env = {
			PATH: "C:/bin",
			CSE_PHYSICS_LOG_URL: "http://127.0.0.1:9/__cse/logs",
			CSE_PHYSICS_LOG_SESSION: host,
			CSE_BROWSER_LOG_SESSION: browser,
			CSE_PROGRAM_URL: "http://127.0.0.1:9/#cse-log-session=" + browser,
		};
		const ran = runInNewContext( `
			${ PhysicsHostLogShell }
			const child = physicsChildEnv(env);
			const calls = [];
			const record = { Time: "2026-12-05T00:00:00.000Z", Severity: "Warning", Category: "Physics", Message: "native step" };
			postPhysicsHostLog(env, { csePhysicsLog: record }, (url, init) => {
				calls.push({ url, init });
				return Promise.resolve();
			});
			postPhysicsHostLog(env, { csePhysicsLog: { ...record, Category: "Runtime" } }, () => { throw new Error("page record"); });
			postPhysicsHostLog({ ...env, CSE_PHYSICS_LOG_URL: "https://evil.example/__cse/logs" }, { csePhysicsLog: record }, () => { throw new Error("other host"); });
			({ child, calls });
		`, { env } ) as {
			child: Record<string, string | undefined>;
			calls: { url: string; init: { headers: Record<string, string>; body: string; }; }[];
		};

		expect( ran.child["CSE_PHYSICS_LOG_SESSION"] ).toBeUndefined();
		expect( ran.child["CSE_PHYSICS_LOG_URL"] ).toBeUndefined();
		expect( ran.child["CSE_PROGRAM_URL"] ).toBeUndefined();
		expect( ran.child["PATH"] ).toBe( "C:/bin" );
		expect( ran.child["CSE_BROWSER_LOG_SESSION"] ).toBe( browser );
		expect( ran.calls ).toHaveLength( 1 );
		expect( ran.calls[0]!.url ).toBe( "http://127.0.0.1:9/__cse/logs" );
		expect( ran.calls[0]!.init.headers["X-CSE-Log-Session"] ).toBe( host );
		expect( ran.calls[0]!.init.body ).not.toContain( browser );
		expect( ran.calls[0]!.init.body ).not.toContain( host );
	} );

	it( "the generated shell strips the host session from the physics process", () => {
		const directory = mkdtempSync( join( tmpdir(), "cse-physics-log-" ) );

		try {
			WriteElectronShell( directory, "Moon" );
			const main = readFileSync( join( directory, "electron-main.cjs" ), "utf8" );

			expect( main ).toContain( "function physicsChildEnv" );
			expect( main ).toContain( "env: physicsChildEnv(process.env)" );
			expect( main ).toContain( "started.on(\"message\", (data) => postPhysicsHostLog(process.env, data, fetch))" );
		}
		finally {
			rmSync( directory, { recursive: true, force: true } );
		}
	} );
} );
