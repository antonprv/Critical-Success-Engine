import { realpath } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { PublishLightingBake } from "../../../../CSEngine/Modules/Editor/LightBaker/Source/PublishLightingBake.ts";
import { InsideProject } from "../../../Modules/ContentBrowser/Source/ProjectStore.ts";

type FProbeBakePublicationArgs = Parameters<typeof PublishLightingBake>;

/** Publishes renderer-produced probe assets beside their project Content map. */
export async function PublishProjectProbeBake(
	root: string, map: string, metadata: FProbeBakePublicationArgs[1], textures: FProbeBakePublicationArgs[2],
	signal?: AbortSignal,
) {
	signal?.throwIfAborted();
	if ( !map.startsWith( "Content/" ) || extname( map ) !== ".cselevelbin" || !metadata.probeField ) {
		throw new TypeError( "Expected a compiled Content map and a probe bake" );
	}
	const output = map.slice( 0, -".cselevelbin".length ) + ".cselight";
	const rootPath = await realpath( root );
	const target = InsideProject( rootPath, output );
	if ( !target || target !== resolve( rootPath, output ) ) {
		throw new Error( "Probe bake output must stay in its Content directory" );
	}
	return PublishLightingBake( target, metadata, textures, signal );
}
