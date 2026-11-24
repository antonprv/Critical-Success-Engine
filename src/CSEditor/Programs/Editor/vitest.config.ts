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
		alias: [
			{ find: /^monaco-editor$/, replacement: resolve(Engine, "node_modules/monaco-editor/esm/vs/index.js") },
			...Object.entries({
			"three/webgpu": resolve(Engine, "Modules/Engine/CSRender/Vendor/three/src/Three.WebGPU.js"),
			"three/tsl": resolve(Engine, "Modules/Engine/CSRender/Vendor/three/src/Three.TSL.js"),
			"@cse/program": resolve(Engine, "Modules/Engine/Program/Source/Index.ts"),
			"@cse/ui": resolve(Engine, "Modules/Engine/UI/Source/index.ts"),
			"monaco-editor/editor/editor.worker": resolve(Engine, "node_modules/monaco-editor/esm/vs/editor/editor.worker.js"),
			"monaco-editor/editor/editor.worker?worker": resolve(Engine, "node_modules/monaco-editor/esm/vs/editor/editor.worker.js") + "?worker",
			"monaco-editor/language/css/css.worker": resolve(Engine, "node_modules/monaco-editor/esm/vs/language/css/css.worker.js"),
			"monaco-editor/language/css/css.worker?worker": resolve(Engine, "node_modules/monaco-editor/esm/vs/language/css/css.worker.js") + "?worker",
			"monaco-editor/language/html/html.worker": resolve(Engine, "node_modules/monaco-editor/esm/vs/language/html/html.worker.js"),
			"monaco-editor/language/html/html.worker?worker": resolve(Engine, "node_modules/monaco-editor/esm/vs/language/html/html.worker.js") + "?worker",
			"monaco-editor/language/json/json.worker": resolve(Engine, "node_modules/monaco-editor/esm/vs/language/json/json.worker.js"),
			"monaco-editor/language/json/json.worker?worker": resolve(Engine, "node_modules/monaco-editor/esm/vs/language/json/json.worker.js") + "?worker",
			"monaco-editor/language/typescript/ts.worker": resolve(Engine, "node_modules/monaco-editor/esm/vs/language/typescript/ts.worker.js"),
			"monaco-editor/language/typescript/ts.worker?worker": resolve(Engine, "node_modules/monaco-editor/esm/vs/language/typescript/ts.worker.js") + "?worker",
			}).map(([find, replacement]) => ({ find, replacement })),
		],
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
