// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { QuasarDefines } from "../../../CSEngine/Modules/Engine/UI/Build/QuasarBuild.mjs";

const Here = dirname(fileURLToPath(import.meta.url));
const Engine = resolve(Here, "../../../CSEngine");

/** The shell's page. Modules come from the engine install in this worktree. */
export default defineConfig({
	root: resolve(Here, "App"),
	plugins: [vue(), tailwindcss()],
	define: QuasarDefines,
	resolve: {
		alias: {
			"@cse/program": resolve(Engine, "Modules/Engine/Program/Source/Index.ts"),
			"@cse/ui": resolve(Engine, "Modules/Engine/UI/Source/index.ts"),
		},
	},
	server: { host: "127.0.0.1", port: 5179, strictPort: true },
});
