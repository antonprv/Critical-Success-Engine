// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { defineConfig } from "vitest/config";

// The check's own code: 100% coverage (the builds it checks are checked by `pnpm check`).
export default defineConfig({
	test: {
		include: ["Tests/**/*.test.ts"],
		environment: "node",
		testTimeout: 120_000,
		coverage: {
			provider: "v8",
			include: ["Source/**/*.ts"],
			exclude: ["Source/Run.ts"],
			reporter: ["text-summary", "html", "json-summary"],
			reportsDirectory: "coverage",
			thresholds: { 100: true, perFile: true },
		},
	},
});
