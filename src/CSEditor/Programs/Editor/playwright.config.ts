// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { defineConfig } from "@playwright/test";

export default defineConfig({
	testDir: "E2E",
	testMatch: "**/*.spec.ts",
	fullyParallel: false,
	workers: 1,
	timeout: 60_000,
	expect: { timeout: 15_000 },
	reporter: [["list"]],
	outputDir: "test-results",
	use: { baseURL: "http://127.0.0.1:5179" },
	webServer: {
		command: "vite --host 127.0.0.1 --port 5179 --strictPort",
		url: "http://127.0.0.1:5179",
		reuseExistingServer: false,
		timeout: 60_000,
	},
});
