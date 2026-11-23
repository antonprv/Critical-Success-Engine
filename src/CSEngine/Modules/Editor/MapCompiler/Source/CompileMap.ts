import { Encode } from "@cse/datastream";

function RecordOf( value: unknown ): Record<string, unknown> {
	if ( typeof value !== "object" || value === null || Array.isArray( value ) ) {
		throw new TypeError( "Expected a map record" );
	}
	return value as Record<string, unknown>;
}

/** Compiles the version 1 subset of .csemap with Blender-basis triangle faces. */
export function CompileMap( text: string, signal?: AbortSignal ): Uint8Array {
	signal?.throwIfAborted();
	const { version, levelId, faces } = RecordOf( JSON.parse( text ) );

	if ( version !== 1 || typeof levelId !== "string" || !levelId.trim()
		|| !Array.isArray( faces ) ) {
		throw new TypeError( "Invalid map version, level ID, or face list" );
	}
	const positions: number[] = [];
	const indices: number[] = [];
	const ids = new Set<string>();

	for ( const face of faces ) {
		const { id, vertices } = RecordOf( face );

		if ( typeof id !== "string" || !id.trim() || ids.has( id ) ) {
			throw new TypeError( `Invalid or duplicate map face ID "${ String( id ) }"` );
		}
		if ( !Array.isArray( vertices ) || vertices.length !== 9
			|| !vertices.every( ( n: unknown ) => (
				typeof n === "number" && Number.isFinite( Math.fround( n ) )
			) ) ) {
			throw new TypeError( `Map face "${ id }" requires three finite vertices` );
		}
		ids.add( id );
		const first = positions.length / 3;
		positions.push( ...vertices.map( Math.fround ) );
		indices.push( first, first + 1, first + 2 );
	}
	return Encode( { version: 1, levelId, positions, indices } );
}
