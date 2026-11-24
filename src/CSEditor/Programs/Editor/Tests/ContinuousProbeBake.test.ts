import { expect, it, vi } from "vitest";
import { ContinuousProbeBake } from "../Source/ContinuousProbeBake.ts";

function PendingBake(): { promise: Promise<void>; reject: (error: Error) => void; } {
	let reject!: (error: Error) => void;
	const promise = new Promise<void>((_resolve, fail) => { reject = fail; });
	return { promise, reject };
}

it( "queues in Manual and drains cancelled work before starting a replacement", async () => {
	const first = PendingBake();
	const bake = vi.fn<( path: string, signal: AbortSignal ) => Promise<void>>()
		.mockReturnValueOnce( first.promise ).mockResolvedValue( undefined );
	const failed = vi.fn();
	const queue = new ContinuousProbeBake( bake, failed );

	queue.Invalidate( "hall" );
	queue.Invalidate( "hall" );
	expect( bake ).not.toHaveBeenCalled();
	queue.SetContinuous( true );
	expect( bake ).toHaveBeenCalledOnce();
	queue.SetBusy( true );
	expect( bake.mock.calls[0]?.[1].aborted ).toBe( true );
	queue.Invalidate( "yard" );
	queue.SetBusy( false );
	expect( bake ).toHaveBeenCalledOnce();

	first.reject( new Error( "cancelled" ) );
	await vi.waitFor( () => expect( bake.mock.calls.map( call => call[0] ) )
		.toEqual( ["hall", "hall", "yard"] ) );
	expect( failed ).not.toHaveBeenCalled();
} );

it( "discards pending documents and cancels the active bake on project change", async () => {
	const active = PendingBake();
	const bake = vi.fn<( path: string, signal: AbortSignal ) => Promise<void>>()
		.mockReturnValueOnce( active.promise ).mockResolvedValue( undefined );
	const failed = vi.fn();
	const queue = new ContinuousProbeBake( bake, failed );

	queue.SetContinuous( true );
	queue.Invalidate( "old-active" );
	queue.Invalidate( "old-pending" );
	queue.Reset();
	expect( bake.mock.calls[0]?.[1].aborted ).toBe( true );
	queue.Invalidate( "new-project" );
	active.reject( new Error( "cancelled" ) );

	await vi.waitFor( () => expect( bake.mock.calls.map( call => call[0] ) )
		.toEqual( ["old-active", "new-project"] ) );
	expect( failed ).not.toHaveBeenCalled();
} );
