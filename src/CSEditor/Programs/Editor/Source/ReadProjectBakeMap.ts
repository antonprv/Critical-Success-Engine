import {
	ReadCompiledLevelGeometry,
} from "../../../../CSEngine/Modules/Engine/CompiledMaps/Source/ReadCompiledLevelGeometry.ts";

/** Reads a compiled map through the editor's Content asset route. */
export async function ReadProjectBakeMap(
	path: string, maximumBytes: number, signal?: AbortSignal,
) {
	const sizeError = () => new RangeError( "Compiled level exceeds the file size limit" );
	if ( !Number.isSafeInteger( maximumBytes ) || maximumBytes < 1 ) throw sizeError();
	const parts = path.split( "/" );
	if ( parts[0] !== "Content" || !path.endsWith( ".cselevelbin" )
		|| parts.some( part => !part || part === "." || part === ".." || part.includes( "\\" ) ) ) {
		throw new TypeError( "Choose a compiled map in Content" );
	}
	const url = "/cse-assets/" + parts.slice( 1 ).map( encodeURIComponent ).join( "/" );
	const response = await fetch( url, { ...(signal && { signal }) } );
	if ( !response.ok ) throw new Error( `Could not read compiled map (HTTP ${ response.status })` );
	const reader = response.body?.getReader();
	if ( !reader ) throw new Error( "Compiled map response has no body" );
	const chunks: Uint8Array[] = [];
	let size = 0;
	let finished = false;
	try {
		if ( Number( response.headers.get( "content-length" ) ) > maximumBytes ) throw sizeError();
		while ( true ) {
			signal?.throwIfAborted();
			const { done, value } = await reader.read();
			if ( done ) break;
			size += value.byteLength;
			if ( size > maximumBytes ) throw sizeError();
			if ( value.byteLength ) chunks.push( value );
		}
		finished = true;
	} finally {
		if ( !finished ) void reader.cancel().catch( () => {} );
		reader.releaseLock();
	}
	signal?.throwIfAborted();
	const bytes = new Uint8Array( size );
	let offset = 0;
	for ( const chunk of chunks ) {
		bytes.set( chunk, offset );
		offset += chunk.byteLength;
	}
	return ReadCompiledLevelGeometry( bytes, maximumBytes );
}
