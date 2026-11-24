import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { ReadCompiledLevelGeometry } from "../../../Engine/CompiledMaps/Source/Index.ts";
import { BakeMapProbes } from "./BakeMapProbes.ts";

/** Explicit bake command for a renderer supplied by an editor host. */
export async function BakeMapProbeFile(
	renderer: Parameters<typeof BakeMapProbes>[0],
	source: string, maximumBytes: number,
	options: Parameters<typeof BakeMapProbes>[2],
	signal?: AbortSignal,
) {
	signal?.throwIfAborted();
	if ( extname( source ).toLowerCase() !== ".cselevelbin" ) {
		throw new TypeError( "Expected a .cselevelbin map to bake" );
	}
	const bytes = await readFile( source, { signal } );
	const map = ReadCompiledLevelGeometry( bytes, maximumBytes );
	return BakeMapProbes( renderer, map, options, signal );
}
