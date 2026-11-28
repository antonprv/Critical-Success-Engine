import { Decode } from "../../../Common/DataStream/Source/Index.ts";
import { ReadSectorBounds, type FSectorBounds } from "./SectorBounds.ts";

export interface FCompiledLevelGeometry {
	readonly LevelId: string;
	readonly Positions: Float32Array;
	readonly LightmapUvs?: Float32Array;
	readonly Indices: Uint32Array;
	readonly Visibility?: ReadonlyMap<string, readonly string[]>;
	readonly TriangleMaterials?: readonly (string | null)[];
	readonly TriangleSectors?: readonly (string | null)[];
	readonly SectorBounds?: ReadonlyMap<string, FSectorBounds>;
}

function ReadVisibility( value: unknown ): ReadonlyMap<string, readonly string[]> {
	if ( !Array.isArray( value ) ) {
		throw new TypeError( "Invalid compiled level visibility" );
	}
	const visibility = new Map<string, readonly string[]>();
	for ( const group of value ) {
		if ( !Array.isArray( group ) || group.length === 0
			|| !group.every( ( target: unknown ) => (
				typeof target === "string" && target.trim() !== ""
			) ) ) {
			throw new TypeError( "Invalid compiled level visibility group" );
		}
		const visible = Object.freeze( [...group] );
		for ( const id of visible ) {
			if ( visibility.has( id ) ) {
				throw new TypeError( `Duplicate visibility sector "${ id }"` );
			}
			visibility.set( id, visible );
		}
	}
	return visibility;
}

/** Reads the version 1 geometry section of a .cselevelbin file. */
export function ReadCompiledLevelGeometry(
	bytes: Uint8Array, maximumBytes: number,
): FCompiledLevelGeometry {
	if ( !Number.isSafeInteger( maximumBytes ) || maximumBytes < 1
		|| bytes.byteLength > maximumBytes ) {
		throw new RangeError( "Compiled level exceeds the file size limit" );
	}
	const decoded = Decode( bytes );

	if ( typeof decoded !== "object" || decoded === null ) {
		throw new TypeError( "Compiled level must contain a record" );
	}
	const {
		version, levelId, positions, indices, visibility, triangleSectors,
		sectorBounds, lightmapUvs, triangleMaterials,
	} =
		decoded as Record<string, unknown>;

	if ( version !== 1 ) {
		throw new Error( "Unsupported compiled level version" );
	}
	if ( typeof levelId !== "string" || levelId.trim() === "" ) {
		throw new TypeError( "Compiled level requires a level ID" );
	}
	if ( !Array.isArray( positions ) || positions.length % 3 !== 0
		|| !positions.every( ( value: unknown ) => (
			typeof value === "number" && Number.isFinite( Math.fround( value ) )
		) ) ) {
		throw new TypeError( "Invalid compiled level positions" );
	}
	const vertexCount = positions.length / 3;
	if ( lightmapUvs !== undefined && (
		!Array.isArray( lightmapUvs ) || lightmapUvs.length !== vertexCount * 2
		|| !lightmapUvs.every( ( uv: unknown ) => (
			typeof uv === "number" && uv >= 0 && uv <= 1
		) )
	) ) {
		throw new TypeError( "Invalid compiled level lightmap UVs" );
	}

	if ( !Array.isArray( indices ) || indices.length % 3 !== 0
		|| !indices.every( ( value: unknown ) => (
			typeof value === "number" && Number.isInteger( value )
			&& value >= 0 && value < vertexCount
		) ) ) {
		throw new TypeError( "Invalid compiled level triangle indices" );
	}
	if ( triangleMaterials !== undefined && (
		!Array.isArray( triangleMaterials ) || triangleMaterials.length !== indices.length / 3
		|| !triangleMaterials.every( ( material: unknown ) => (
			material === null || (typeof material === "string" && material.trim() !== "")
		) )
	) ) {
		throw new TypeError( "Invalid compiled level triangle materials" );
	}
	const groups = visibility === undefined ? undefined : ReadVisibility( visibility );
	if ( triangleSectors !== undefined && (
		!Array.isArray( triangleSectors ) || triangleSectors.length !== indices.length / 3
		|| !triangleSectors.every( ( sector: unknown ) => (
			sector === null || (typeof sector === "string" && groups?.has( sector ))
		) )
	) ) {
		throw new TypeError( "Invalid compiled level triangle sectors" );
	}
	return {
		LevelId: levelId,
		Positions: Float32Array.from( positions ),
		...(lightmapUvs === undefined ? {}
			: { LightmapUvs: Float32Array.from( lightmapUvs ) }),
		Indices: Uint32Array.from( indices ),
		...(triangleMaterials === undefined ? {}
			: { TriangleMaterials: Object.freeze( triangleMaterials ) }),
		...(groups === undefined ? {} : { Visibility: groups }),
		...(sectorBounds === undefined ? {} : {
			SectorBounds: ReadSectorBounds( sectorBounds, groups ?? new Map() ),
		}),
		...(triangleSectors === undefined ? {}
			: { TriangleSectors: Object.freeze( triangleSectors ) }),
	};
}

/** @deprecated Use FCompiledLevelGeometry. */
export type { FCompiledLevelGeometry as CompiledLevelGeometry };
