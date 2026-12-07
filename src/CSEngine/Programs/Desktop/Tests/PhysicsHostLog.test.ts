// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Session } from "node:inspector/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PhysicsHostLogShell } from "../Source/Main/PhysicsHostLog";
import { WriteElectronShell } from "../Source/Main/ProjectElectronShell";

describe( "native physics project log", () => {
	const coveragePath = process.env["CSE_PHYSICS_LOG_COVERAGE"];
	let inspector: Session | undefined;

	beforeAll( async () => {
		if ( !coveragePath ) return;
		inspector = new Session();
		inspector.connect();
		await inspector.post( "Profiler.enable" );
		await inspector.post( "Profiler.startPreciseCoverage", {
			callCount: true, detailed: true,
		} );
	} );

	afterAll( async () => {
		if ( !inspector || !coveragePath ) return;
		try {
			const { result } = await inspector.post( "Profiler.takePreciseCoverage" );
			const scripts = result.filter( script => script.functions.some(
				fn => fn.functionName === "physicsLogTarget",
			) );
			expect( scripts.length ).toBeGreaterThan( 0 );
			writeFileSync( coveragePath, JSON.stringify( {
				source: PhysicsHostLogShell,
				scripts,
			} ) );
		}
		finally {
			await inspector.post( "Profiler.stopPreciseCoverage" );
			await inspector.post( "Profiler.disable" );
			inspector.disconnect();
		}
	} );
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
		`, { env, AbortSignal, crypto } ) as {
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
		`, { AbortSignal, crypto } ) as () => Promise<{
			early: boolean;
			requests: { Message: string; }[][];
			reports: string[];
		}>;
		const result = await exercise();
		expect( result.early ).toBe( false );
		// After the first success, a refused batch must not be skipped.
		expect( result.requests.map( batch => batch.length ) ).toEqual( [1, 16, 16] );
		expect( result.requests[1] ).toEqual( result.requests[2] );
		expect( result.requests.slice( 0, 2 ).flat().map( record => record.Message ) )
			.toEqual( Array.from( { length: 17 }, ( _, index ) => String( index ) ) );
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
				const statuses = [503, 204, 429, 204, 500, 204, 403];
				const sender = createPhysicsHostLog(env, (_url, options) => {
					requests.push(options.body);
					const status = statuses.shift();
					return Promise.resolve({ ok: status === 204, status });
				}, message => reports.push(message));
				const record = message => ({ csePhysicsLog: {
					Time: "2026-12-06", Category: "Physics", Severity: "Warning", Message: message,
				} });
				for (let index = 0; index < 49; index++) sender.enqueue(record(String(index)));
				await sender.drain();
				return { requests: requests.map(body => JSON.parse(body).records), reports, statuses };
			})();
		`, { AbortSignal, crypto } ) as {
			requests: { Message: string; }[][];
			reports: string[];
			statuses: number[];
		};

		expect( result.requests.map( batch => batch.length ) ).toEqual( [16, 16, 16, 16, 16, 16, 1] );
		expect( result.requests[0] ).toEqual( result.requests[1] );
		expect( result.requests[2] ).toEqual( result.requests[3] );
		expect( result.requests[4] ).toEqual( result.requests[5] );
		expect( result.requests[6]![0]!.Message ).toBe( "48" );
		expect( result.statuses ).toEqual( [] );
		expect( result.reports ).toEqual( [
			"Physics log delivery failed (HTTP 403).",
			"Physics log delivery was not fully acknowledged (1 records).",
		] );
	} );

	it( "replays an ambiguous transport failure with the identical receipt", async () => {
		const result = await runInNewContext( `
			${ PhysicsHostLogShell }
			(async () => {
				const requests = [];
				const reports = [];
				const sender = createPhysicsHostLog({
					CSE_PHYSICS_LOG_URL: "http://127.0.0.1:9/__cse/logs",
					CSE_PHYSICS_LOG_SESSION: "ab".repeat(32),
				}, async (_url, init) => {
					requests.push({ header: init.headers["X-CSE-Log-Batch"], body: init.body });
					if (requests.length === 1) throw new TypeError("response lost");
					return { ok: true, status: 204 };
				}, message => reports.push(message));
				for (let index = 0; index < 17; index++) sender.enqueue({ csePhysicsLog: {
					Time: "2026-12-06", Category: "Physics", Severity: "Error", Message: String(index),
				} });
				await sender.drain();
				return { requests, reports };
			})();
		`, { AbortSignal, crypto } ) as {
			requests: { header: string; body: string; }[];
			reports: string[];
		};

		expect( result.requests ).toHaveLength( 3 );
		expect( result.requests[0]?.header ).toMatch( /^[a-f0-9-]{36}:1$/u );
		expect( result.requests[1] ).toEqual( result.requests[0] );
		expect( result.requests[2]?.header )
			.toBe( result.requests[0]?.header.replace( /:1$/u, ":2" ) );
		expect( JSON.parse( result.requests[2]!.body ).records )
			.toEqual( [{ Time: "2026-12-06", Category: "Physics", Severity: "Error", Message: "16" }] );
		expect( result.reports ).toEqual( [] );
	} );

	it( "reports an exhausted ambiguous transport failure", async () => {
		const result = await runInNewContext( `
			${ PhysicsHostLogShell }
			(async () => {
				const reports = [];
				const requests = [];
				let notifyFailure;
				const failed = new Promise(resolve => { notifyFailure = resolve; });
				const sender = createPhysicsHostLog({
					CSE_PHYSICS_LOG_URL: "http://127.0.0.1:9/__cse/logs",
					CSE_PHYSICS_LOG_SESSION: "ab".repeat(32),
				}, async (_url, init) => {
					requests.push({ header: init.headers["X-CSE-Log-Batch"], body: init.body });
					throw new Error("response lost");
				}, message => { reports.push(message); notifyFailure(); });
				const record = { Time: "2026-12-06", Category: "Physics", Severity: "Error", Message: "native failure" };
				sender.enqueue({ csePhysicsLog: record });
				await failed;
				sender.enqueue({ csePhysicsLog: { ...record, Message: "later failure" } });
				await sender.drain();
				return { requests, reports };
			})();
		`, { AbortSignal, crypto } ) as { requests: { header: string; body: string; }[]; reports: string[]; };

		expect( result.requests ).toHaveLength( 2 );
		expect( result.requests[0]?.header ).toMatch( /^[a-f0-9-]{36}:1$/u );
		expect( result.requests[1] ).toEqual( result.requests[0] );
		expect( result.reports ).toEqual( [
			"Physics log delivery failed (transport error).",
			"Physics log dropped 1 records.",
			"Physics log delivery was not fully acknowledged (1 records)."
		] );
	} );

	it( "rejects invalid targets and malformed physics records before transport", async () => {
		const result = await runInNewContext( `
			${ PhysicsHostLogShell }
			(async () => {
				const env = { CSE_PHYSICS_LOG_URL: "http://localhost:9/__cse/logs", CSE_PHYSICS_LOG_SESSION: "ab".repeat(32) };
				const record = { Time: "2026-12-06", Category: "Physics", Severity: "Info", Message: "valid" };
				const calls = [];
				const report = [];
				const send = async (url, init) => {
					calls.push({ url, records: JSON.parse(init.body).records });
					return { ok: true, status: 204 };
				};
				for (const invalid of [{}, { ...env, CSE_PHYSICS_LOG_SESSION: 1 }, { ...env, CSE_PHYSICS_LOG_SESSION: "bad" }]) {
					const sender = createPhysicsHostLog(invalid, send, line => report.push(line));
					sender.enqueue({ csePhysicsLog: record });
					await sender.drain();
				}
				const sender = createPhysicsHostLog(env, send, line => report.push(line));
				for (const data of [null, {}, {csePhysicsLog: 1}, {csePhysicsLog: []},
					{csePhysicsLog: {...record, Extra: true}}, {csePhysicsLog: {...record, Severity: "Fatal"}},
					...[
						{Time: 1}, {Time: ""}, {Time: "t".repeat(41)},
						{Message: 1}, {Message: ""}, {Message: "m".repeat(1025)},
						{Message: "bad" + String.fromCharCode(10)},
					].map(fields => ({csePhysicsLog: {...record, ...fields}}))
				]) sender.enqueue(data);
				sender.enqueue({csePhysicsLog: record});
				await sender.drain();
				return {calls, report};
			})();
		`, { AbortSignal, crypto } ) as { calls: { url: string; records: unknown[]; }[]; report: string[]; };

		expect( result.calls ).toEqual( [{
			url: "http://localhost:9/__cse/logs",
			records: [{ Time: "2026-12-06", Category: "Physics", Severity: "Info", Message: "valid" }],
		}] );
		expect( result.report ).toEqual( [] );
	} );

	it( "waits for concurrent drains, seals enqueue and tolerates response cleanup rejection", async () => {
		const result = await runInNewContext( `
			${ PhysicsHostLogShell }
			(async () => {
				const calls = [];
				const reports = [];
				let complete;
				let cancelled = 0;
				const held = new Promise(resolve => { complete = resolve; });
				const sender = createPhysicsHostLog({
					CSE_PHYSICS_LOG_URL: "http://localhost:9/__cse/logs",
					CSE_PHYSICS_LOG_SESSION: "ab".repeat(32),
				}, (_url, init) => { calls.push(init.body); return held; }, line => reports.push(line));
				const record = { Time: "2026-12-06", Category: "Physics", Severity: "Debug", Message: "accepted" };
				sender.enqueue({csePhysicsLog: record});
				await Promise.resolve();
				let drained = 0;
				const first = sender.drain().then(() => drained++);
				const second = sender.drain().then(() => drained++);
				sender.enqueue({csePhysicsLog: {...record, Message: "after seal"}});
				await Promise.resolve();
				const early = drained;
				complete({ok: true, status: 204, body: {cancel: () => { cancelled++; return Promise.reject(new Error("cleanup")); }}});
				await Promise.all([first, second]);
				await sender.drain();
				return {calls, reports, early, drained, cancelled};
			})();
		`, { AbortSignal, crypto } ) as { calls: string[]; reports: string[]; early: number; drained: number; cancelled: number; };

		expect( result.early ).toBe( 0 );
		expect( result.drained ).toBe( 2 );
		expect( result.cancelled ).toBe( 1 );
		expect( result.calls ).toHaveLength( 1 );
		expect( JSON.parse( result.calls[0]! ).records ).toEqual( [
			{ Time: "2026-12-06", Category: "Physics", Severity: "Debug", Message: "accepted" },
		] );
		expect( result.reports ).toEqual( [] );
	} );

	it( "flushes records arriving between the completed flush and its finalizer", async () => {
		const result = await runInNewContext( `
			${ PhysicsHostLogShell }
			(async () => {
				const calls = [];
				const reports = [];
				let added;
				const arrived = new Promise(resolve => { added = resolve; });
				const record = { Time: "2026-12-06", Category: "Physics", Severity: "Info", Message: "first" };
				const sender = createPhysicsHostLog({
					CSE_PHYSICS_LOG_URL: "http://localhost:9/__cse/logs",
					CSE_PHYSICS_LOG_SESSION: "ab".repeat(32),
				}, (_url, init) => {
					calls.push({body: init.body, header: init.headers["X-CSE-Log-Batch"]});
					if (calls.length === 1) {
						Promise.resolve().then(() => Promise.resolve().then(() => {
							sender.enqueue({csePhysicsLog: {...record, Message: "late"}});
							added();
						}));
					}
					return Promise.resolve({ok: true, status: 204});
				}, line => reports.push(line));
				sender.enqueue({csePhysicsLog: record});
				await arrived;
				await sender.drain();
				return {calls, reports};
			})();
		`, { AbortSignal, crypto } ) as { calls: { body: string; header: string; }[]; reports: string[]; };

		expect( result.calls ).toHaveLength( 2 );
		expect( result.calls[1]?.header ).toBe( result.calls[0]?.header.replace( /:1$/u, ":2" ) );
		expect( result.calls.map( call => JSON.parse( call.body ).records[0].Message ) ).toEqual( ["first", "late"] );
		expect( result.reports ).toEqual( [] );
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
