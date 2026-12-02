// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EventEmitter } from "node:events";
import type { Worker, WorkerOptions } from "node:worker_threads";
import type {
	FScriptCatalogEntry,
} from "../Source/Engine/Projects/ProjectScriptCatalogStatus";
import { afterEach, expect, it, vi } from "vitest";
import {
	BuildProjectScriptCatalogInWorker,
} from "../BuildTools/ProjectScriptCatalogThread";

const Project = {} as Parameters<typeof BuildProjectScriptCatalogInWorker>[0];
const Rules = {} as Parameters<typeof BuildProjectScriptCatalogInWorker>[2];
const Entries: readonly FScriptCatalogEntry[] = [{
	Name: "CFoo", File: "Foo.ts", Export: "CFoo", Module: "Game",
	Text: "export class CFoo {}",
}];

class FakeWorker extends EventEmitter {
	public readonly terminate = vi.fn( async () => 1 );
}

function Fixture() {
	const worker = new FakeWorker();
	const create = vi.fn(
		( _url: URL, _options: WorkerOptions ) => worker as unknown as Worker,
	);

	return { worker, create };
}

afterEach( () => vi.restoreAllMocks() );

it(
	"resolves a successful response and terminates the worker once",
	async () => {
		const f = Fixture();
		const controller = new AbortController();
		const result = BuildProjectScriptCatalogInWorker(
			Project, [], Rules, controller.signal, f.create,
		);
		f.worker.emit( "message", { ok: true, entries: Entries } );
		await expect( result ).resolves.toEqual( Entries );
		expect( f.create ).toHaveBeenCalledOnce();
		expect( f.create.mock.calls[0]![0].href )
			.toContain( "ProjectScriptCatalogWorker.cjs" );
		expect( f.worker.terminate ).toHaveBeenCalledOnce();
		f.worker.emit( "error", new Error( "late worker error" ) );
		f.worker.emit( "exit", 0 );
		expect( f.worker.terminate ).toHaveBeenCalledOnce();
	},
);

it( "absorbs termination failures after receiving a result", async () => {
	const f = Fixture();
	f.worker.terminate.mockRejectedValueOnce( new Error( "termination failed" ) );
	const result = BuildProjectScriptCatalogInWorker(
		Project, [], Rules, new AbortController().signal, f.create,
	);
	f.worker.emit( "message", { ok: true, entries: Entries } );
	await expect( result ).resolves.toEqual( Entries );
	await Promise.resolve();
	expect( f.worker.terminate ).toHaveBeenCalledOnce();
} );

it.each( [true, false] )(
	"preserves worker diagnostics with stack=%s",
	async hasStack => {
		const f = Fixture();
		const controller = new AbortController();
		const result = BuildProjectScriptCatalogInWorker(
			Project, [], Rules, controller.signal, f.create,
		);
		f.worker.emit( "message", {
			ok: false,
			error: {
				message: "Component catalog failed",
				...( hasStack ? { stack: "worker stack" } : {} ),
			},
		} );
		await expect( result ).rejects.toThrow( "Component catalog failed" );
		expect( f.worker.terminate ).toHaveBeenCalledOnce();
	},
);

it( "rejects worker errors and message deserialization errors", async () => {
	const workerError = Fixture();
	const workerFailure = BuildProjectScriptCatalogInWorker(
		Project, [], Rules, new AbortController().signal, workerError.create,
	);
	workerError.worker.emit( "error", new Error( "worker load failed" ) );
	await expect( workerFailure ).rejects.toThrow( "worker load failed" );
	expect( workerError.worker.terminate ).toHaveBeenCalledOnce();

	const messageError = Fixture();
	const messageFailure = BuildProjectScriptCatalogInWorker(
		Project, [], Rules, new AbortController().signal, messageError.create,
	);
	messageError.worker.emit(
		"messageerror",
		new Error( "invalid worker message" ),
	);
	await expect( messageFailure ).rejects.toThrow( "invalid worker message" );
	expect( messageError.worker.terminate ).toHaveBeenCalledOnce();
} );

it( "rejects an unexpected worker exit before its response", async () => {
	const f = Fixture();
	const result = BuildProjectScriptCatalogInWorker(
		Project, [], Rules, new AbortController().signal, f.create,
	);
	f.worker.emit( "exit", 7 );
	await expect( result ).rejects.toThrow( "exited with code 7" );
	expect( f.worker.terminate ).toHaveBeenCalledOnce();
} );

it( "terminates on cancellation and ignores late messages", async () => {
	const f = Fixture();
	const controller = new AbortController();
	const result = BuildProjectScriptCatalogInWorker(
		Project, [], Rules, controller.signal, f.create,
	);
	controller.abort();
	await expect( result ).rejects.toThrow( "Script catalog build aborted" );
	expect( f.worker.terminate ).toHaveBeenCalledOnce();
	f.worker.emit( "message", { ok: true, entries: Entries } );
	expect( f.worker.terminate ).toHaveBeenCalledOnce();
} );

it(
	"defaults an omitted entry list and a missing worker error message",
	async () => {
		const success = Fixture();
		const empty = BuildProjectScriptCatalogInWorker(
			Project, [], Rules, new AbortController().signal, success.create,
		);
		success.worker.emit( "message", { ok: true } );
		await expect( empty ).resolves.toEqual( [] );

		const failure = Fixture();
		const failed = BuildProjectScriptCatalogInWorker(
			Project, [], Rules, new AbortController().signal, failure.create,
		);
		failure.worker.emit( "message", { ok: false, error: {} } );
		await expect( failed ).rejects.toThrow(
			"The script catalog worker failed.",
		);
	},
);

it(
	"cancels if the signal aborts while the worker is being created",
	async () => {
		const f = Fixture();
		const controller = new AbortController();
		f.create.mockImplementationOnce( () => {
			controller.abort();
			return f.worker as unknown as Worker;
		} );
		const result = BuildProjectScriptCatalogInWorker(
			Project, [], Rules, controller.signal, f.create,
		);
		await expect( result ).rejects
			.toThrow( "Script catalog build aborted" );
		expect( f.worker.terminate ).toHaveBeenCalledOnce();
	},
);

it( "does not create a worker for an already aborted build", async () => {
	const f = Fixture();
	const controller = new AbortController();
	controller.abort();
	await expect( BuildProjectScriptCatalogInWorker(
		Project, [], Rules, controller.signal, f.create,
	) ).rejects.toThrow( "Script catalog build aborted" );
	expect( f.create ).not.toHaveBeenCalled();
} );
