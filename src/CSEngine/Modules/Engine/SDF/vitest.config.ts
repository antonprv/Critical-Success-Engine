// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { defineConfig } from "vitest/config";
import { ThreeAliases } from "../CSRender/ThreeAliases.ts";

// The SDF module's tests (Node; CSRender's shaders built without a GPU);
// every file at 100% coverage. The demo page is checked in a real browser,
// not here.
export default defineConfig( {
	resolve: { alias: ThreeAliases() },
	test: {
		// the heavy tests (meshing, shaders) take seconds, more when
		// every package runs at once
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
