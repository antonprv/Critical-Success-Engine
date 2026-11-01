// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EngineTypesPlugin } from "../../../Core/BuildTools/EngineTypes.ts";
import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { QuasarDefines } from "@cse/ui/build";

const RootDirectory = fileURLToPath(new URL(".", import.meta.url));

/** The UI Designer, an editor module: its page builds to Binaries/Modules/Editor/UIDesigner. */
export default defineConfig({
	// The engine's declarations, for the code editor's TypeScript (virtual:cse/engine-types).
	plugins: [vue(), tailwindcss(), EngineTypesPlugin()],
	// Quasar\'s widgets of @cse/ui are built from Quasar\'s sources, which expect its build flags.
	define: QuasarDefines,
	// Relative paths: the desktop app opens the built page from disk (file://).
	base: "./",
	server: {
		host: "127.0.0.1",
		port: 5175,
		// The UI module and the engine core come from their sources (workspace packages).
		fs: { allow: [resolve(RootDirectory, "../../..")] },
	},
	preview: { host: "127.0.0.1", port: 4176 },
	build: {
		outDir: resolve(RootDirectory, "../../../Intermediate/Modules/Editor/UIDesigner"),
		emptyOutDir: true,
		sourcemap: true,
		chunkSizeWarningLimit: 4096,
		rollupOptions: {
			input: {
				index: resolve(RootDirectory, "index.html"),
				player: resolve(RootDirectory, "player.html"),
			},
		},
	},
});
