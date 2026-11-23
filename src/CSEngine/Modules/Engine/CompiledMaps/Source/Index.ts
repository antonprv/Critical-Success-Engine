import { Decode } from "@cse/datastream";

export { CreateCompiledLevelMeshRenderer } from "./GeometryMesh.ts";

export interface CompiledLevelGeometry {
	readonly LevelId: string;
	readonly Positions: Float32Array;
	readonly Indices: Uint32Array;
}

/** Reads the version 1 geometry section of a .cselevelbin file. */
export function ReadCompiledLevelGeometry(
	bytes: Uint8Array, maximumBytes: number,
): CompiledLevelGeometry {
	if ( !Number.isSafeInteger( maximumBytes ) || maximumBytes < 1
		|| bytes.byteLength > maximumBytes ) {
		throw new RangeError( "Compiled level exceeds the file size limit" );
	}
	const decoded = Decode( bytes );

	if ( typeof decoded !== "object" || decoded === null ) {
		throw new TypeError( "Compiled level must contain a record" );
	}
	const { version, levelId, positions, indices } = decoded as Record<string, unknown>;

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

	if ( !Array.isArray( indices ) || indices.length % 3 !== 0
		|| !indices.every( ( value: unknown ) => (
			typeof value === "number" && Number.isInteger( value )
			&& value >= 0 && value < vertexCount
		) ) ) {
		throw new TypeError( "Invalid compiled level triangle indices" );
	}
	return {
		LevelId: levelId,
		Positions: Float32Array.from( positions ),
		Indices: Uint32Array.from( indices ),
	};
}
