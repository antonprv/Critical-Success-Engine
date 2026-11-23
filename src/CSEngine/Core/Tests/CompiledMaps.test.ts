import { ReadCompiledLevelGeometry } from "@cse/compiled-maps";
import { Encode } from "@cse/datastream";
import { expect, it } from "vitest";

const geometry = {
	version: 1, levelId: "hall",
	positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2],
};

it( "reads prepared triangles from a compiled level file", () => {
	const bytes = Encode( geometry );
	expect( ReadCompiledLevelGeometry( bytes, bytes.length ) ).toEqual( {
		LevelId: "hall",
		Positions: new Float32Array( geometry.positions ),
		Indices: new Uint32Array( geometry.indices ),
	} );
	expect( () => ReadCompiledLevelGeometry( bytes, bytes.length - 1 ) )
		.toThrow( "file size limit" );
} );

it( "rejects unsupported versions and invalid geometry", () => {
	for ( const [record, message] of [
		[{ ...geometry, version: 2 }, "version"],
		[{ ...geometry, positions: [0, 1, 1e100] }, "positions"],
		[{ ...geometry, indices: [0, 1, 3] }, "indices"],
	] as const ) {
		expect( () => ReadCompiledLevelGeometry( Encode( record ), 1024 ) )
			.toThrow( message );
	}
	const truncated = new Uint8Array( [0xdd, 0xff, 0xff, 0xff, 0xff] );
	expect( () => ReadCompiledLevelGeometry( truncated, 1024 ) )
		.toThrow( "remaining bytes" );
} );
