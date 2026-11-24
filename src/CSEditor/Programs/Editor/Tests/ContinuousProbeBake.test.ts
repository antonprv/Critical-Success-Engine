import { expect, it, vi } from "vitest";
import { ContinuousProbeBake } from "../Source/ContinuousProbeBake.ts";

it( "queues in Manual and drains cancelled work before starting a replacement", async () => {
	const first = Promise.withResolvers<void>();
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
