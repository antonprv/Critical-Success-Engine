// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { resolve } from "node:path";

/**
 * The bundlers' aliases of three.js for a package that uses CSRender: its
 * code is CSRender's own (Vendor/three), as in the engine's builds.
 */
export function ThreeAliases(): Record<string, string> {
	const vendor = resolve( import.meta.dirname, "Vendor/three" );

	return {
		"three/webgpu": resolve( vendor, "src/Three.WebGPU.js" ),
		"three/src": resolve( vendor, "src" ),
		"three/tsl": resolve( vendor, "src/Three.TSL.js" ),
		"three/addons": resolve( vendor, "examples/jsm" ),
	};
}
