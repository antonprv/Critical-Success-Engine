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
	it( "the parent posts a physics record with its own session", async () => {
		const host = "ab".repeat( 32 );
		const browser = "cd".repeat( 32 );
		const env = {
			PATH: "C:/bin",
			CSE_PHYSICS_LOG_URL: "http://127.0.0.1:9/__cse/logs",
			CSE_PHYSICS_LOG_SESSION: host,
			CSE_BROWSER_LOG_SESSION: browser,
			CSE_PROGRAM_URL: "http://127.0.0.1:9/#cse-log-session=" + browser,
		};
		const ran = await runInNewContext( `
			${ PhysicsHostLogShell }
			(async () => {
				const child = physicsChildEnv(env);
				const calls = [];
				const record = { Time: "2026-12-05T00:00:00.000Z", Severity: "Warning", Category: "Physics", Message: "native step" };
				const main = createPhysicsHostLog(env, async (url, init) => {
					calls.push({ url, init });
					return { ok: true, status: 204 };
				}, () => { throw new Error("delivery failed"); });
				main.enqueue({ csePhysicsLog: record });
				main.enqueue({ csePhysicsLog: { ...record, Category: "Runtime" } });
				const foreign = createPhysicsHostLog({ ...env, CSE_PHYSICS_LOG_URL: "https://evil.example/__cse/logs" },
					() => { throw new Error("other host"); }, () => undefined);
				foreign.enqueue({ csePhysicsLog: record });
				await main.drain();
				await foreign.drain();
				return { child, calls };
			})();
		`, { env, AbortSignal } ) as {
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

	it( "drains accepted native records and reports HTTP failure and queue overflow", async () => {
		const exercise = runInNewContext( `
			${ PhysicsHostLogShell }
			async () => {
				const env = {
					CSE_PHYSICS_LOG_URL: "http://127.0.0.1:9/__cse/logs",
					CSE_PHYSICS_LOG_SESSION: "ab".repeat(32),
				};
				let first;
				const requests = [];
				const reports = [];
				const sender = createPhysicsHostLog(env, (_url, options) => {
					requests.push(JSON.parse(options.body).records);
					return requests.length === 1
						? new Promise(resolve => { first = resolve; })
						: Promise.resolve({ ok: false, status: 503 });
				}, message => reports.push(message));
				for (let index = 0; index < 80; index++) {
					if (index === 1) await Promise.resolve();
					sender.enqueue({ csePhysicsLog: {
						Time: "2026-12-06", Category: "Physics", Severity: "Warning", Message: String(index),
					} });
				}
				let completed = false;
				const drained = sender.drain().then(() => { completed = true; });
				await Promise.resolve();
				const early = completed;
				first({ ok: true, status: 204 });
				await drained;
				return { early, requests, reports };
			}
		`, { AbortSignal } ) as () => Promise<{
			early: boolean;
			requests: { Message: string; }[][];
			reports: string[];
		}>;
		const result = await exercise();
		expect( result.early ).toBe( false );
		// First request succeeds; each later batch receives two refusals.
		const unique = result.requests.filter( ( _, index ) => index === 0 || index % 2 === 1 );
		expect( unique.flat().map( record => record.Message ) )
			.toEqual( Array.from( { length: 64 }, ( _, index ) => String( index ) ) );
		expect( result.requests ).toHaveLength( 9 );
		for ( let index = 1; index < result.requests.length; index += 2 ) {
			expect( result.requests[index] ).toEqual( result.requests[index + 1] );
		}
		expect( result.reports ).toContain( "Physics log delivery was not fully acknowledged (63 records)." );
		expect( result.requests.every( records => records.length <= 16 ) ).toBe( true );
		expect( result.reports ).toContain( "Physics log delivery failed (HTTP 503)." );
		expect( result.reports ).toContain( "Physics log dropped 16 records." );
	} );

	it( "retries a transient HTTP refusal once before acknowledging the batch", async () => {
		const result = await runInNewContext( `
			${ PhysicsHostLogShell }
			(async () => {
				const env = {
					CSE_PHYSICS_LOG_URL: "http://127.0.0.1:9/__cse/logs",
					CSE_PHYSICS_LOG_SESSION: "ab".repeat(32),
				};
				const requests = [];
				const reports = [];
				const statuses = [503, 204, 429, 204, 403];
				const sender = createPhysicsHostLog(env, (_url, options) => {
					requests.push(options.body);
					const status = statuses.shift();
					return Promise.resolve({ ok: status === 204, status });
				}, message => reports.push(message));
				const record = message => ({ csePhysicsLog: {
					Time: "2026-12-06", Category: "Physics", Severity: "Warning", Message: message,
				} });
				for (let index = 0; index < 33; index++) sender.enqueue(record(String(index)));
				await sender.drain();
				return { requests: requests.map(body => JSON.parse(body).records), reports, statuses };
			})();
		`, { AbortSignal } ) as {
			requests: { Message: string; }[][];
			reports: string[];
			statuses: number[];
		};

		expect( result.requests.map( batch => batch.length ) ).toEqual( [16, 16, 16, 16, 1] );
		expect( result.requests[0] ).toEqual( result.requests[1] );
		expect( result.requests[2] ).toEqual( result.requests[3] );
		expect( result.requests[4]![0]!.Message ).toBe( "32" );
		expect( result.statuses ).toEqual( [] );
		expect( result.reports ).toEqual( [
			"Physics log delivery failed (HTTP 403).",
			"Physics log delivery was not fully acknowledged (1 records).",
		] );
	} );

	it( "reports an ambiguous transport failure without replaying the batch", async () => {
		const result = await runInNewContext( `
			${ PhysicsHostLogShell }
			(async () => {
				const reports = [];
				let requests = 0;
				const sender = createPhysicsHostLog({
					CSE_PHYSICS_LOG_URL: "http://127.0.0.1:9/__cse/logs",
					CSE_PHYSICS_LOG_SESSION: "ab".repeat(32),
				}, async () => {
					requests++;
					throw new Error("response lost");
				}, message => reports.push(message));
				sender.enqueue({ csePhysicsLog: {
					Time: "2026-12-06", Category: "Physics", Severity: "Error", Message: "native failure",
				} });
				await sender.drain();
				return { requests, reports };
			})();
		`, { AbortSignal } ) as { requests: number; reports: string[]; };

		expect( result.requests ).toBe( 1 );
		expect( result.reports ).toEqual( [
			"Physics log delivery failed (transport error).",
			"Physics log delivery was not fully acknowledged (1 records).",
		] );
	} );

	it( "the generated shell strips the host session from the physics process", () => {
		const directory = mkdtempSync( join( tmpdir(), "cse-physics-log-" ) );

		try {
			WriteElectronShell( directory, "Moon" );
			const main = readFileSync( join( directory, "electron-main.cjs" ), "utf8" );

			expect( main ).toContain( "function physicsChildEnv" );
			expect( main ).toContain( "env: physicsChildEnv(process.env)" );
			expect( main ).toContain( "started.on(\"message\", physicsLog.enqueue)" );
		}
		finally {
			rmSync( directory, { recursive: true, force: true } );
		}
	} );
} );
