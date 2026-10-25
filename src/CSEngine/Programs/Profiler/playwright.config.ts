// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { defineConfig } from "@playwright/test";

// The profiler as a user runs it: built by @cse/program (E2E/global-setup.ts), started in Electron with a trace.
//   pnpm test:e2e      (PROFILER_SHOTS=<folder>: where the screenshots go; the system's temp otherwise)
export default defineConfig({
	testDir: "E2E",
	testMatch: "**/*.spec.ts",
	globalSetup: "./E2E/global-setup.ts",
	fullyParallel: false,
	workers: 1,
	timeout: 120_000,
	expect: { timeout: 15_000 },
	reporter: [["list"]],
	outputDir: "test-results",
});
