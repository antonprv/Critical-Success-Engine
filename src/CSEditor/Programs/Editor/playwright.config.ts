// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { defineConfig } from "@playwright/test";

const port = Number(process.env["CSE_EDITOR_TEST_PORT"] ?? 5179);

export default defineConfig({
	testDir: "E2E",
	testMatch: "**/*.spec.ts",
	fullyParallel: false,
	workers: 1,
	timeout: 60_000,
	expect: { timeout: 15_000 },
	reporter: [["list"]],
	outputDir: "test-results",
	use: { baseURL: `http://127.0.0.1:${port}` },
	webServer: {
		env: { CSE_EDITOR_BROWSER_TEST: "1" },
		command: `vite --host 127.0.0.1 --port ${port} --strictPort`,
		url: `http://127.0.0.1:${port}`,
		reuseExistingServer: false,
		timeout: 60_000,
	},
});
