// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { resolve } from "node:path";
import { defineConfig } from "vite";

// CSRender's demo page (Demo/): `pnpm dev`. three.js is its own code here
// (Vendor/three), as in the engine's builds.
export default defineConfig( {
	root: resolve( import.meta.dirname, "Demo" ),
	resolve: {
		alias: {
			"three/webgpu": resolve(
				import.meta.dirname,
				"Vendor/three/src/Three.WebGPU.js",
			),
			"three/src": resolve( import.meta.dirname, "Vendor/three/src" ),
			"three/tsl": resolve(
				import.meta.dirname,
				"Vendor/three/src/Three.TSL.js",
			),
			"three/addons": resolve(
				import.meta.dirname,
				"Vendor/three/examples/jsm",
			),
		},
	},
	server: { host: "127.0.0.1", port: 5191, strictPort: true },
} );
