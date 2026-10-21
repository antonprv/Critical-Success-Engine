// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

// CSRender's tests (Node: three.js's scene objects need no GPU; the renderer
// is stood in for). Our sources at 100% per file; three.js's own code
// (Vendor/three) is measured separately as it is rewritten.
export default defineConfig( {
	// three.js's code: ours, carried over (its types: tsconfig.json)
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
	test: {
		testTimeout: 30000,
		include: [ "Tests/**/*.test.ts" ],
		clearMocks: true,
		restoreMocks: true,
		coverage: {
			provider: "v8",
			include: [ "Source/**/*.ts" ],
			reporter: [ "text-summary", "html", "json-summary" ],
			reportsDirectory: "coverage",
			thresholds: { 100: true, perFile: true },
		},
	},
} );
