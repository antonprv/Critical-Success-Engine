import { Encode } from "@cse/datastream";
import { IsConvexFace } from "./ConvexFace.ts";
import { CompileVisibility } from "./Visibility.ts";

function RecordOf( value: unknown ): Record<string, unknown> {
	if ( typeof value !== "object" || value === null || Array.isArray( value ) ) {
		throw new TypeError( "Expected a map record" );
	}
	return value as Record<string, unknown>;
}

/** Compiles Blender-basis triangle and convex polygon faces from .csemap v1. */
export function CompileMap( text: string, signal?: AbortSignal ): Uint8Array {
	signal?.throwIfAborted();
	const { version, levelId, faces, sectors, portals } =
		RecordOf( JSON.parse( text ) );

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
		if ( !Array.isArray( vertices ) || vertices.length < 9
			|| vertices.length % 3 !== 0
			|| !vertices.every( ( n: unknown ) => (
				typeof n === "number" && Number.isFinite( Math.fround( n ) )
			) ) ) {
			throw new TypeError( `Map face "${ id }" requires finite vertex triples` );
		}
		const rounded = vertices.map( Math.fround );
		if ( rounded.length > 9 && !IsConvexFace( rounded ) ) {
			throw new TypeError( `Map face "${ id }" must be planar and strictly convex` );
		}
		ids.add( id );
		const first = positions.length / 3;
		for ( const coordinate of rounded ) {
			positions.push( coordinate );
		}
		for ( let i = 1; i < rounded.length / 3 - 1; i++ ) {
			indices.push( first, first + i, first + i + 1 );
		}
	}
	const visibility = sectors === undefined && portals === undefined
		? undefined : CompileVisibility( sectors, portals );
	return Encode( {
		version: 1, levelId, positions, indices,
		...(visibility === undefined ? {} : { visibility }),
	} );
}
