import { afterEach, expect, it, vi } from "vitest";
import { ReadProjectBakeMap } from "../Source/ReadProjectBakeMap.ts";

afterEach( () => vi.unstubAllGlobals() );

it.each( [undefined, "1", "128"] )( "cancels an oversized map stream with content length %s", async length => {
	const cancel = vi.fn();
	const body = new ReadableStream<Uint8Array>( {
		start( controller ) {
			controller.enqueue( new Uint8Array( 3 ) );
			controller.enqueue( new Uint8Array( 3 ) );
		},
		cancel,
	} );
	const response = new Response( body, { headers: length ? { "content-length": length } : {} } );
	vi.stubGlobal( "fetch", vi.fn().mockResolvedValue( response ) );
	await expect( ReadProjectBakeMap( "Content/hall.cselevelbin", 5 ) ).rejects.toThrow( /file size limit/ );
	expect( cancel ).toHaveBeenCalledOnce();
	expect( body.locked ).toBe( false );
} );
