// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { QuasarDefines } from "../../../CSEngine/Modules/Engine/UI/Build/QuasarBuild.mjs";

const Here = dirname(fileURLToPath(import.meta.url));
const Engine = resolve(Here, "../../../CSEngine");

/** The shell's unit tests. The page itself is covered by the browser run. */
export default defineConfig({
	plugins: [vue(), tailwindcss()],
	define: QuasarDefines,
	resolve: {
		alias: {
			"@cse/program": resolve(Engine, "Modules/Engine/Program/Source/Index.ts"),
			"@cse/ui": resolve(Engine, "Modules/Engine/UI/Source/index.ts"),
		},
	},
	test: {
		include: ["Tests/**/*.test.ts"],
		environment: "jsdom",
		setupFiles: ["Tests/Setup.ts"],
		clearMocks: true,
		restoreMocks: true,
		silent: "passed-only",
		coverage: {
			provider: "v8",
			include: ["Source/**/*.ts"],
			exclude: ["Source/Program.ts"],
			reporter: ["text-summary", "html", "json-summary"],
			reportsDirectory: "coverage",
			thresholds: { 100: true, perFile: true },
		},
	},
});
