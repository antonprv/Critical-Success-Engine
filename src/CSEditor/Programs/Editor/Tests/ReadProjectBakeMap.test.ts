import { afterEach, expect, it, vi } from "vitest";
import { CompileMap } from "../../../../CSEngine/Modules/Editor/MapCompiler/Source/CompileMap.ts";
import { ReadProjectBakeMap } from "../Source/ReadProjectBakeMap.ts";

afterEach( () => vi.unstubAllGlobals() );

it( "decodes a compiled map from the encoded Content URL and releases the stream", async () => {
	const bytes = CompileMap( JSON.stringify( {
		version: 1, levelId: "hall",
		faces: [{ id: "wall", vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0] }],
	} ) );
	const body = new ReadableStream<Uint8Array>( {
		start( controller ) {
			controller.enqueue( new Uint8Array() );
			controller.enqueue( bytes.subarray( 0, 7 ) );
			controller.enqueue( bytes.subarray( 7 ) );
			controller.close();
		},
	} );
	const request = vi.fn().mockResolvedValue( new Response( body ) );
	vi.stubGlobal( "fetch", request );
	const { signal } = new AbortController();
	await expect( ReadProjectBakeMap( "Content/My Maps/Hall #1.cselevelbin", bytes.length, signal ) )
		.resolves.toMatchObject( { LevelId: "hall" } );
	expect( request ).toHaveBeenCalledWith( "/cse-assets/My%20Maps/Hall%20%231.cselevelbin", { signal } );
	expect( body.locked ).toBe( false );
} );

it( "rejects unsafe paths and invalid limits before fetching and reports response failures", async () => {
	const request = vi.fn()
		.mockResolvedValueOnce( new Response( null, { status: 404 } ) )
		.mockResolvedValueOnce( new Response( null ) );
	vi.stubGlobal( "fetch", request );
	const valid = "Content/hall.cselevelbin";
	await expect( ReadProjectBakeMap( valid, 0 ) ).rejects.toThrow( RangeError );
	for ( const unsafe of ["Assets/hall.cselevelbin", "Content/hall.cselevel",
		"Content/../hall.cselevelbin", "Content//hall.cselevelbin",
		"Content/./hall.cselevelbin", "Content/maps\\hall.cselevelbin"] ) {
		await expect( ReadProjectBakeMap( unsafe, 128 ) ).rejects.toThrow( TypeError );
	}
	expect( request ).not.toHaveBeenCalled();
	await expect( ReadProjectBakeMap( valid, 128 ) ).rejects.toThrow( "HTTP 404" );
	await expect( ReadProjectBakeMap( valid, 128 ) ).rejects.toThrow( "response has no body" );
} );

it.each( [undefined, "1", "128"] )( "cancels an oversized map stream with content length %s", async length => {
	const cancel = vi.fn().mockRejectedValue( new Error( "Transport closed during cancellation" ) );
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
