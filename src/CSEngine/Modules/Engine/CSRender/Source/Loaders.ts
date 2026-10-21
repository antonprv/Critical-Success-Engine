// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import type { CsModelsOptions, Loaders } from "./CsModels";
import type { CsRenderer } from "./CsRenderer";

/** three.js's loaders (loading needs a browser: workers, WASM). */
export function MakeLoaders(
	renderer: CsRenderer,
	options: CsModelsOptions,
): Loaders {
	const draco = new DRACOLoader();
	const ktx2 = new KTX2Loader().detectSupport( renderer.Three as never );

	// (else their own, next to them: the bundler ships them as assets)
	if ( options.Decoders !== undefined ) {
		draco.setDecoderPath( `${ options.Decoders }draco/` );
		ktx2.setTranscoderPath( `${ options.Decoders }basis/` );
	}

	if ( renderer.Backend === "WebGL1" ) {
		// WebGL1 takes no compressed texture that isn't a power of two:
		// Basis is transcoded to plain RGBA there
		const config = ( ktx2 as unknown as {
			workerConfig: Record<string, boolean>;
		} ).workerConfig;

		for ( const key of Object.keys( config ) ) {
			config[key] = false;
		}
	}
	const gltf = new GLTFLoader()
		.setDRACOLoader( draco )
		.setKTX2Loader( ktx2 )
		.setMeshoptDecoder( MeshoptDecoder );

	return { Gltf: gltf, Draco: draco, Ktx2: ktx2 };
}
