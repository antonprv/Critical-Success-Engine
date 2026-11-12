// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { QuasarDefines } from "../../../CSEngine/Modules/Engine/UI/Build/QuasarBuild.mjs";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { ClassifyProject } from "./ProjectServe.ts";

const Here = dirname(fileURLToPath(import.meta.url));
const Engine = resolve(Here, "../../../CSEngine");

/** The shell's page. Modules come from the engine install in this worktree. */
export default defineConfig({
	root: resolve(Here, "App"),
	plugins: [vue(), tailwindcss(), ProjectFiles()],
	define: QuasarDefines,
	resolve: {
		alias: {
			"@cse/program": resolve(Engine, "Modules/Engine/Program/Source/Index.ts"),
			"@cse/ui": resolve(Engine, "Modules/Engine/UI/Source/index.ts"),
			"monaco-editor/editor/editor.worker": resolve(Engine, "node_modules/monaco-editor/esm/vs/editor/editor.worker.js"),
			"monaco-editor/language/css/css.worker": resolve(Engine, "node_modules/monaco-editor/esm/vs/language/css/css.worker.js"),
			"monaco-editor/language/html/html.worker": resolve(Engine, "node_modules/monaco-editor/esm/vs/language/html/html.worker.js"),
			"monaco-editor/language/json/json.worker": resolve(Engine, "node_modules/monaco-editor/esm/vs/language/json/json.worker.js"),
			"monaco-editor/language/typescript/ts.worker": resolve(Engine, "node_modules/monaco-editor/esm/vs/language/typescript/ts.worker.js"),
		},
	},
	server: { host: "127.0.0.1", port: 5179, strictPort: true },
});

const ProjectRoot = "C:\\Users\\User\\CSE Projects\\CH";

/** Serves the open project's asset and source lists. Missing folder returns an empty project. */
function ProjectFiles() {
	return {
		name: "cse-project-files",
		configureServer(server) {
			server.middlewares.use("/cse-project.json", (_request, response) => {
				response.setHeader("content-type", "application/json");
				response.end(JSON.stringify(ReadProject(ProjectRoot)));
			});
		},
	};
}

function ReadProject(root) {
	try {
		const files = [];
		const walk = (dir) => {
			for (const name of readdirSync(dir)) {
				if (name === "node_modules" || name.startsWith(".")) continue;
				const full = join(dir, name);
				if (statSync(full).isDirectory()) walk(full);
				else files.push(relative(root, full).replaceAll("\\", "/"));
			}
		};
		walk(root);
		const descriptor = files.find((file) => file.endsWith(".cseproject"));
		const parsed = descriptor ? JSON.parse(readFileSync(join(root, descriptor), "utf8")) : {};
		return ClassifyProject(files, parsed.Name || "Project");
	} catch {
		return { Name: "", Content: [], Source: [] };
	}
}
