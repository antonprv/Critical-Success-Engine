import type { IncomingMessage, ServerResponse } from "node:http";
import { PublishProjectProbeBake } from "./PublishProjectProbeBake.ts";

const MaxBodyBytes = 90 * 1024 * 1024;

/** Accepts completed raster assets from the local editor renderer. */
export function ProbeBakeMiddleware( root: string ) {
	return async ( request: IncomingMessage, response: ServerResponse ): Promise<void> => {
		response.setHeader( "content-type", "application/json" );
		if ( request.method !== "POST" ) {
			response.writeHead( 405, { Allow: "POST" } ).end();
			return;
		}
		if ( request.headers["content-type"]?.split( ";" )[0]?.trim() !== "application/json" ) {
			response.writeHead( 415 ).end();
			return;
		}
		const controller = new AbortController();
		response.once( "close", () => controller.abort() );
		try {
			const chunks: Buffer[] = [];
			let length = 0;
			for await ( const chunk of request ) {
				length += chunk.length;
				if ( length <= MaxBodyBytes ) chunks.push( chunk );
			}
			if ( length > MaxBodyBytes ) {
				response.writeHead( 413 ).end();
				return;
			}
			const body = JSON.parse( Buffer.concat( chunks ).toString( "utf8" ) );
			if ( typeof body?.map !== "string" || !Array.isArray( body.textures )
				|| body.textures.length < 1 || body.textures.length > 2 || !body.metadata?.probeField ) {
				throw new TypeError( "Invalid probe bake request" );
			}
			const textures = body.textures.map( ( encoded: unknown ) => {
				if ( typeof encoded !== "string" ) throw new TypeError( "Invalid bake texture" );
				const bytes = Buffer.from( encoded, "base64" );
				if ( bytes.toString( "base64" ) !== encoded ) throw new TypeError( "Invalid bake texture" );
				return bytes;
			} );
			const manifest = await PublishProjectProbeBake(
				root, body.map, body.metadata, textures, controller.signal,
			);
			response.end( JSON.stringify( manifest ) );
		} catch {
			if ( !response.destroyed ) {
				response.writeHead( 400 ).end( JSON.stringify( { Error: "Probe bake could not be published." } ) );
			}
		}
	};
}
