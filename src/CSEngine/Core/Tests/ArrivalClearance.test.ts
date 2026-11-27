import { afterEach, expect, it, vi } from "vitest";
import {
	IsArrivalClear,
	type FArrivalSweep,
} from "../Source/Modules/Physics/ArrivalClearance";

const sweep: FArrivalSweep = {
	vertices: [], origin: [0, 0, 1], direction: [0, 0, -1],
	distance: 1, radius: 0.1,
};

class QueryWorker extends EventTarget {
	public readonly postMessage = vi.fn();

	public readonly terminate = vi.fn();
}

function StubWorker() {
	const worker = new QueryWorker();
	const create = vi.fn( class {
		public constructor() {
			return worker;
		}
	} );
	vi.stubGlobal( "Worker", create );
	return { worker, create };
}

afterEach( () => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
} );

it( "skips worker startup for an already cancelled request", async () => {
	const { create } = StubWorker();
	const reason = new Error( "cancelled before start" );
	await expect( IsArrivalClear( sweep, AbortSignal.abort( reason ) ) )
		.rejects.toBe( reason );
	expect( create ).not.toHaveBeenCalled();
} );

it( "terminates the worker on cancellation in flight", async () => {
	const { worker } = StubWorker();
	const controller = new AbortController();
	const result = IsArrivalClear( sweep, controller.signal );
	const reason = new Error( "cancelled" );
	controller.abort( reason );

	await expect( result ).rejects.toBe( reason );
	expect( worker.terminate ).toHaveBeenCalledOnce();
} );

it( "terminates an unresponsive worker on timeout", async () => {
	vi.useFakeTimers();
	const { worker } = StubWorker();
	const result = IsArrivalClear( sweep );
	const rejection = expect( result ).rejects.toThrow( "timed out" );
	await vi.advanceTimersByTimeAsync( 30_000 );

	await rejection;
	expect( worker.terminate ).toHaveBeenCalledOnce();
} );

it(
	"rejects an invalid worker response and terminates the worker",
	async () => {
		const { worker } = StubWorker();
		const result = IsArrivalClear( sweep );
		worker.dispatchEvent( new MessageEvent( "message", { data: null } ) );

		await expect( result ).rejects.toThrow( "Invalid arrival response" );
		expect( worker.terminate ).toHaveBeenCalledOnce();
	},
);

it.each( [true, false] )(
	"returns the worker's clearance result %s",
	async clear => {
		vi.useFakeTimers();
		const { worker } = StubWorker();
		const result = IsArrivalClear( sweep );
		expect( worker.postMessage ).toHaveBeenCalledExactlyOnceWith( {
			type: "arrival-sweep", sweep,
		} );
		worker.dispatchEvent(
			new MessageEvent( "message", { data: { clear } } ),
		);
		await expect( result ).resolves.toBe( clear );
		expect( worker.terminate ).toHaveBeenCalledOnce();
		expect( vi.getTimerCount() ).toBe( 0 );
	},
);

it.each( [
	["error", { message: "Could not load physics" }, "Could not load physics"],
	["error", {}, "Arrival worker failed"],
	["messageerror", {}, "Unreadable arrival worker response"],
	["message", { data: { error: "Sweep failed" } }, "Sweep failed"],
] )( "cleans up a failed %s response", async ( type, fields, message ) => {
	vi.useFakeTimers();
	const { worker } = StubWorker();
	const result = IsArrivalClear( sweep );
	worker.dispatchEvent( Object.assign( new Event( type ), fields ) );
	await expect( result ).rejects.toThrow( message );
	expect( worker.terminate ).toHaveBeenCalledOnce();
	expect( vi.getTimerCount() ).toBe( 0 );
} );

it(
	"releases the worker, abort listener and timer when sending the request "
		+ "fails",
	async () => {
		vi.useFakeTimers();
		const { worker } = StubWorker();
		const controller = new AbortController();
		const added = vi.spyOn( controller.signal, "addEventListener" );
		const removed = vi.spyOn( controller.signal, "removeEventListener" );
		const reason = new Error( "Cannot send arrival sweep" );
		worker.postMessage.mockImplementationOnce( () => {
			throw reason;
		} );

		await expect( IsArrivalClear( sweep, controller.signal ) ).rejects
			.toBe( reason );

		expect( added )
			.toHaveBeenCalledWith(
				"abort",
				expect.any( Function ),
				{ once: true },
			);
		expect( removed )
			.toHaveBeenCalledWith( "abort", added.mock.calls[0]![1] );
		expect( worker.terminate ).toHaveBeenCalledOnce();
		expect( vi.getTimerCount() ).toBe( 0 );
	},
);
