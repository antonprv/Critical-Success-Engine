import {
	ReadCompiledLevelGeometry,
} from "../../../../CSEngine/Modules/Engine/CompiledMaps/Source/ReadCompiledLevelGeometry.ts";

/** Reads a compiled map through the editor's Content asset route. */
export async function ReadProjectBakeMap(
	path: string, maximumBytes: number, signal?: AbortSignal,
) {
	const parts = path.split( "/" );
	if ( parts[0] !== "Content" || !path.endsWith( ".cselevelbin" )
		|| parts.some( part => !part || part === "." || part === ".." || part.includes( "\\" ) ) ) {
		throw new TypeError( "Choose a compiled map in Content" );
	}
	const url = "/cse-assets/" + parts.slice( 1 ).map( encodeURIComponent ).join( "/" );
	const response = await fetch( url, { ...(signal && { signal }) } );
	if ( !response.ok ) throw new Error( `Could not read compiled map (HTTP ${ response.status })` );
	return ReadCompiledLevelGeometry( new Uint8Array( await response.arrayBuffer() ), maximumBytes );
}
