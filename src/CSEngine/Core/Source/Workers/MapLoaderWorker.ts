import type {
	FMapLoadReply, FMapLoadRequest,
} from "../Engine/Scenes/CSMapLoader";
import { ReadMapDocument } from "../Engine/Scenes/MapDocument";
import { ReadCompiledMapDocument } from "../Engine/Scenes/CompiledMapDocument";
import { WorkerScope } from "./Common/WorkerScope";

self.onmessage = async ( { data }: MessageEvent<FMapLoadRequest> ) => {
	const { id, url } = data;

	try {
		const response = await fetch( url );

		if ( !response.ok ) {
			throw new Error( `Map fetch failed (HTTP ${ response.status })` );
		}
		const map = new URL( url ).pathname.endsWith( ".csemapbin" )
			? ReadCompiledMapDocument(
				new Uint8Array( await response.arrayBuffer() ),
			)
			: ReadMapDocument( await response.text() );

		WorkerScope().postMessage( { id, map } satisfies FMapLoadReply );
	} catch ( error ) {
		WorkerScope().postMessage( {
			id, error: error instanceof Error ? error.message : String( error ),
		} satisfies FMapLoadReply );
	}
};
