import { Encode } from "@cse/datastream";
import { IsConvexFace } from "./ConvexFace.ts";
import { CompileVisibility } from "./Visibility.ts";
import { ReadSectorBounds } from "../../../Engine/CompiledMaps/Source/SectorBounds.ts";

function RecordOf( value: unknown ): Record<string, unknown> {
	if ( typeof value !== "object" || value === null || Array.isArray( value ) ) {
		throw new TypeError( "Expected a map record" );
	}
	return value as Record<string, unknown>;
}

/** Compiles Blender-basis triangle and convex polygon faces from .csemap v1. */
export function CompileMap( text: string, signal?: AbortSignal ): Uint8Array {
	signal?.throwIfAborted();
	const { version, levelId, faces, sectors, portals, sectorBounds } =
		RecordOf( JSON.parse( text ) );

	if ( version !== 1 || typeof levelId !== "string" || !levelId.trim()
		|| !Array.isArray( faces ) ) {
		throw new TypeError( "Invalid map version, level ID, or face list" );
	}
	const positions: number[] = [];
	const lightmapUvs: number[] = [];
	let hasLightmapUvs: boolean | undefined;
	const indices: number[] = [];
	const ids = new Set<string>();
	const visibility = sectors === undefined && portals === undefined
		? undefined : CompileVisibility( sectors, portals );
	const knownSectors = new Set( visibility?.flat() );
	const bounds = sectorBounds === undefined ? undefined
		: Object.fromEntries( [...ReadSectorBounds( sectorBounds, knownSectors )]
			.sort( ( [a], [b] ) => a < b ? -1 : Number( a > b ) ) );
	const triangleMaterials: (string | null)[] = [];
	const triangleSectors: (string | null)[] = [];

	for ( const face of faces ) {
		const { id, vertices, sector, material, lightmapUvs: faceUvs } = RecordOf( face );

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
		if ( sector !== undefined
			&& (typeof sector !== "string" || !knownSectors.has( sector )) ) {
			throw new TypeError( `Map face "${ id }" references an unknown sector` );
		}
		if ( material !== undefined && (typeof material !== "string" || !material.trim()) ) {
			throw new TypeError( `Invalid material reference on map face "${ id }"` );
		}
		ids.add( id );
		const first = positions.length / 3;
		hasLightmapUvs ??= faceUvs !== undefined;
		if ( hasLightmapUvs !== (faceUvs !== undefined) ) {
			throw new TypeError( `Inconsistent lightmap UVs on map face "${ id }"` );
		}
		if ( faceUvs !== undefined ) {
			if ( !Array.isArray( faceUvs ) || faceUvs.length !== rounded.length / 3 * 2
				|| !faceUvs.every( ( uv: unknown ) => (
					typeof uv === "number" && uv >= 0 && uv <= 1
				) ) ) {
				throw new TypeError( `Invalid lightmap UVs on map face "${ id }"` );
			}
			for ( const uv of faceUvs ) {
				lightmapUvs.push( Math.fround( uv ) );
			}
		}
		for ( const coordinate of rounded ) {
			positions.push( coordinate );
		}
		for ( let i = 1; i < rounded.length / 3 - 1; i++ ) {
			indices.push( first, first + i, first + i + 1 );
			triangleSectors.push( sector ?? null );
			triangleMaterials.push( material ?? null );
		}
	}
	return Encode( {
		version: 1, levelId, positions, indices,
		...(triangleMaterials.some( material => material !== null ) ? { triangleMaterials } : {}),
		...(hasLightmapUvs ? { lightmapUvs } : {}),
		...(visibility === undefined ? {} : { visibility }),
		...(bounds === undefined ? {} : { sectorBounds: bounds }),
		...(triangleSectors.some( sector => sector !== null )
			? { triangleSectors } : {}),
	} );
}
