// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, searchForWorkspaceRoot } from "vite";
import { QuasarDefines } from "../../../CSEngine/Modules/Engine/UI/Build/QuasarBuild.mjs";
import { EngineTypesPlugin } from "../../../CSEngine/Core/BuildTools/EngineTypes.ts";
import { ModuleOfFile, ProjectRules, ResolveProject } from "../../../CSEngine/Core/BuildTools/ProjectPlugin.ts";
import { RulesFileOf, RulesTargetOf } from "../../../CSEngine/Core/BuildTools/ModuleRulesFiles.ts";
import { SummarizeProjectModules, type FEditorProjectModules } from "./Source/ProjectModuleSummary.ts";
import { ReadProjectModuleSelection, WriteProjectModuleSelection } from "./Source/ProjectModuleSelectionHost.ts";
import { ParseProject } from "../../../CSEngine/Core/Source/Engine/Projects/ProjectDescriptor.ts";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { ClassifyProject, ProjectDescriptorPath, TypeBodies } from "./ProjectServe.ts";
import { ReadSceneDocument, SaveSceneDocument } from "../../Modules/SceneEdit/Source/SceneStore.ts";
import { MapPreviewLimit, ReadMapPreview, SaveMapPreview } from "../../Modules/SceneEdit/Source/MapPreviewStore.ts";
import { MapSettingsPath, ParseMapSettings } from "../../../CSEngine/Core/Source/Engine/Projects/MapSettings.ts";
import { IsMapModelPath } from "../../../CSEngine/Core/Source/Engine/Projects/MapModelPath.ts";
import { ReadMapDocument } from "../../../CSEngine/Core/Source/Engine/Scenes/MapDocument.ts";
import { IsMapPath } from "../../Modules/SceneEdit/Source/MapSceneSource.ts";
import { CreateContentAsset, CreateNewFile, CreateNewFolder, ReadContentAsset, ReadFolderStore, ReadProjectText, RenameProjectEntry, WriteFolderStore, WriteProjectText } from "../../Modules/ContentBrowser/Source/ProjectStore.ts";
import { ProbeBakeMiddleware } from "./Source/ProbeBakeMiddleware.ts";
import { ValidateModelImport } from "../../Modules/ContentBrowser/Source/ModelImport.ts";
import { ImportModelBundle } from "../../Modules/ContentBrowser/Source/ModelBundle.ts";

const Here = dirname(fileURLToPath(import.meta.url));
const Engine = resolve(Here, "../../../CSEngine");

/** The shell's page. Modules come from the engine install in this worktree. */
export default defineConfig(({ command }) => ({
	root: resolve(Here, "App"),
	plugins: [vue(), tailwindcss(), EngineTypesPlugin(), ProjectFiles()],
	define: { ...QuasarDefines, __CSE_EDITOR_BROWSER_TEST__: JSON.stringify(command === "serve" && process.env["CSE_EDITOR_BROWSER_TEST"] === "1") },
	// Worker entry points must reach Vite's worker transform rather than prebundling.
	optimizeDeps: { exclude: ["monaco-editor"] },
	resolve: {
		alias: [
			{ find: /^monaco-editor$/, replacement: resolve(Engine, "node_modules/monaco-editor/esm/vs/index.js") },
			...Object.entries({
			"@cse/program": resolve(Engine, "Modules/Engine/Program/Source/Index.ts"),
			"@cse/ui": resolve(Engine, "Modules/Engine/UI/Source/index.ts"),
			"@cse/csrender": resolve(Engine, "Modules/Engine/CSRender/Source"),
			"three/webgpu": resolve(Engine, "Modules/Engine/CSRender/Vendor/three/src/Three.WebGPU.js"),
			"three/src": resolve(Engine, "Modules/Engine/CSRender/Vendor/three/src"),
			"three/tsl": resolve(Engine, "Modules/Engine/CSRender/Vendor/three/src/Three.TSL.js"),
			"three/addons": resolve(Engine, "Modules/Engine/CSRender/Vendor/three/examples/jsm"),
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
	server: {
		host: "127.0.0.1", port: 5179, strictPort: true,
		fs: { allow: [
			searchForWorkspaceRoot(Here),
			resolve(Engine, "Modules/Engine/UI/Source/Quasar/Fonts"),
		] },
		headers: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "credentialless" },
	},
}));

const ProjectRoot = process.env["CSE_EDITOR_PROJECT"] ?? "C:\\Users\\User\\CSE Projects\\CH";
const EngineComponents = resolve(Here, "../../../CSEngine/Core/Source/Engine/Components");

function ReadDefaultScene(root: string): ReturnType<typeof ReadSceneDocument> {
	const project = ReadProject(root);
	const text = ReadProjectText(root, MapSettingsPath);
	let startup = "";
	try { if (text !== null) startup = ParseMapSettings(text).LoadFirst; }
	catch { return { Error: "Invalid project map settings.", Code: "invalid" }; }
	for (const path of project.Content) {
		if (!IsMapPath(path)) continue;
		const map = ReadSceneDocument(root, path);
		if (!("Error" in map) && (!startup || ReadMapDocument(map.Text).id === startup)) return map;
	}
	if (startup) return { Error: `Startup map "${startup}" was not found.`, Code: "invalid" };
	return { Error: "No authored maps were found in Content.", Code: "io" };
}

async function ReadProjectEngineModules(file: string | undefined): Promise<FEditorProjectModules & { EngineModules: readonly string[] }> {
	if (file) {
		let ModuleRuleFiles: string[] = [];
		try {
			const project = ResolveProject(file, { Registry: "", Default: "" });
			ModuleRuleFiles = project.Project.Modules.map(({ Name, Entry, Rules }) =>
				relative(project.Directory, resolve(project.Directory, Rules ?? RulesFileOf(Name, Entry))).replaceAll("\\", "/"));
			const rules = await ProjectRules(project, [resolve(Engine, "Modules/Engine")], RulesTargetOf("development"));
			return { EngineModules: rules.EnabledEngine, ModuleSummary: SummarizeProjectModules(rules), ModuleRuleFiles };
		} catch (error) {
			return {
				EngineModules: [],
				ModuleRulesError: error instanceof Error ? error.message : String(error),
				ModuleRuleFiles,
			};
		}
	}
	return { EngineModules: [] };
}

/** Serves the open project's asset and source lists. Missing folder returns an empty project. */
function ProjectFiles() {
	return {
		name: "cse-project-files",
		configureServer(server) {
			server.middlewares.use("/cse-probe-bake", ProbeBakeMiddleware(ProjectRoot));
			server.middlewares.use("/cse-module-selection", async (request, response) => {
				response.setHeader("content-type", "application/json");
				const file = ReadProject(ProjectRoot).ProjectFile;
				const plugins = [resolve(Engine, "Modules/Engine")];
				const reply = (result) => {
					response.statusCode = "Error" in result ? result.Code === "conflict" ? 409 : 422 : 200;
					response.end(JSON.stringify(result));
				};
				if (request.method === "GET") {
					const selected = new URL(request.url ?? "", "http://127.0.0.1").searchParams.get("module");
					reply(await ReadProjectModuleSelection(file, plugins, selected ?? undefined));
				}
				else if (request.method === "POST") ReadJson(request, async (body) => {
					reply(await WriteProjectModuleSelection(file, plugins, body && typeof body === "object" ? body : {}));
				});
				else { response.statusCode = 405; response.end(); }
			});
			server.middlewares.use("/cse-import-bundle", (request, response) => {
				response.setHeader("content-type", "application/json");
				if (request.method !== "POST") { response.statusCode = 405; response.end(); return; }
				const chunks: Buffer[] = []; let size = 0;
				request.on("data", (chunk: Buffer) => { size += chunk.length; if (size <= 90 * 1024 * 1024) chunks.push(chunk); });
				request.on("end", () => {
					if (size > 90 * 1024 * 1024) { response.statusCode = 413; response.end(JSON.stringify({ Error: "The files are too large." })); return; }
					try {
						const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
						if (typeof body.Folder !== "string" || typeof body.Model !== "string" || !Array.isArray(body.Files) || body.Files.length > 512) throw new Error("invalid");
						let total = 0;
						const files = body.Files.map((entry) => {
							if (!entry || typeof entry.Path !== "string" || typeof entry.Data !== "string") throw new Error("invalid");
							const bytes = Buffer.from(entry.Data, "base64");
							if (bytes.toString("base64") !== entry.Data || (total += bytes.length) > 64 * 1024 * 1024) throw new Error("invalid");
							return { Path: entry.Path, Bytes: bytes };
						});
						const result = ImportModelBundle(ProjectRoot, body.Folder, body.Model, files);
						response.statusCode = "Error" in result ? result.Code === "conflict" ? 409 : result.Code === "denied" ? 422 : 500 : 200;
						response.end(JSON.stringify(result));
					} catch { response.statusCode = 400; response.end(JSON.stringify({ Error: "The model files could not be read." })); }
				});
			});
			server.middlewares.use("/cse-import", (request, response) => {
				response.setHeader("content-type", "application/json");
				if (request.method !== "POST") { response.statusCode = 405; response.end(JSON.stringify({ Error: "Choose a model to import." })); return; }
				const path = new URL(request.url ?? "", "http://127.0.0.1").searchParams.get("path") ?? "";
				const chunks: Buffer[] = []; let length = 0;
				request.on("data", (chunk: Buffer) => { length += chunk.length; if (length <= 64 * 1024 * 1024) chunks.push(chunk); });
				request.on("end", () => {
					if (length > 64 * 1024 * 1024) { response.statusCode = 413; response.end(JSON.stringify({ Error: "The file is too large." })); return; }
					const bytes = Buffer.concat(chunks), error = ValidateModelImport(path.split("/").at(-1) ?? "", bytes);
					if (error) { response.statusCode = 422; response.end(JSON.stringify({ Error: error })); return; }
					const result = CreateContentAsset(ProjectRoot, path, bytes);
					response.statusCode = "Error" in result ? result.Code === "conflict" ? 409 : result.Code === "denied" ? 403 : 500 : 200;
					response.end(JSON.stringify(result));
				});
			});
			server.middlewares.use("/cse-assets", (request, response) => {
				if (request.method !== "GET" && request.method !== "HEAD") { response.statusCode = 405; response.end(); return; }
				let path = "";
				try { path = decodeURIComponent(new URL(request.url ?? "", "http://127.0.0.1").pathname).replace(/^\//, ""); }
				catch { response.statusCode = 400; response.end(); return; }
				const asset = ReadContentAsset(ProjectRoot, `Content/${path}`);
				if (!asset) { response.statusCode = 404; response.end(); return; }
				const extension = path.slice(path.lastIndexOf(".")).toLowerCase();
				const types = { ".gltf": "model/gltf+json", ".glb": "model/gltf-binary", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".ktx2": "image/ktx2" };
				response.setHeader("content-type", types[extension] ?? "application/octet-stream");
				response.setHeader("x-content-type-options", "nosniff");
				response.end(request.method === "HEAD" ? undefined : asset);
			});
			server.middlewares.use("/cse-content-models.json", (_request, response) => {
				response.setHeader("content-type", "application/json");
				try {
					response.end(JSON.stringify(ReadContentModels(ProjectRoot)));
				} catch {
					response.statusCode = 500;
					response.end("[]");
				}
			});
			server.middlewares.use("/cse-project.json", async (_request, response) => {
				response.setHeader("content-type", "application/json");
				const project = ReadProject(ProjectRoot);
				const rules = await ReadProjectEngineModules(project.ProjectFile);
				if (rules.ModuleRulesError) server.config.logger.error(rules.ModuleRulesError);
				response.end(JSON.stringify({ ...project, ...rules }));
			});
			server.middlewares.use("/cse-scene.json", (request, response) => {
				response.setHeader("content-type", "application/json");
				if (request.method === "POST") {
					ReadJson(request, (body) => {
						const result = typeof body.Path === "string" && typeof body.Expected === "string"
							? SaveSceneDocument(ProjectRoot, body.Path, body.Expected, body.Entities)
							: { Error: "Open a scene before saving.", Code: "denied" };
						response.statusCode = "Code" in result ? result.Code === "conflict" ? 409 : result.Code === "denied" ? 403 : result.Code === "invalid" ? 422 : 500 : 200;
						response.end(JSON.stringify(result));
					});
					return;
				}
				if (request.method !== "GET") { response.statusCode = 405; response.end(); return; }
				const query = new URL(request.url ?? "", "http://127.0.0.1").searchParams;
				const requested = query.get("path") ?? "";
				const result = requested
					? ReadSceneDocument(ProjectRoot, requested)
					: ReadDefaultScene(ProjectRoot);
				response.statusCode = "Error" in result ? 422 : 200;
				if ("Text" in result && query.has("preview")) {
					response.setHeader("cache-control", "no-store");
					response.end(JSON.stringify({ ...result, Preview: ReadMapPreview(ProjectRoot, result.Text) }));
				} else response.end(JSON.stringify(result));
			});
			server.middlewares.use("/cse-map-preview", (request, response) => {
				if (request.method !== "POST") { response.statusCode = 405; response.end(); return; }
				if (request.headers["content-type"] !== "application/octet-stream") {
					response.statusCode = 415; response.end(); return;
				}
				const path = new URL(request.url ?? "", "http://127.0.0.1").searchParams.get("path") ?? "";
				const map = ReadSceneDocument(ProjectRoot, path);
				if ("Error" in map) { response.statusCode = 422; response.end(); return; }
				const chunks: Buffer[] = [];
				let size = 0;
				const limit = Math.ceil(MapPreviewLimit / 3) * 4 + "data:image/png;base64,".length;
				request.on("data", (chunk: Buffer) => {
					size += chunk.length;
					if (size <= limit) chunks.push(chunk);
					else if (!response.writableEnded) {
						chunks.length = 0;
						response.statusCode = 413;
						response.end();
					}
				});
				request.on("end", () => {
					if (response.writableEnded) return;
					const saved = SaveMapPreview(ProjectRoot, map.Text, Buffer.concat(chunks).toString("utf8"));
					response.statusCode = saved ? 204 : 422;
					response.end();
				});
			});
			server.middlewares.use("/cse-types.json", async (_request, response) => {
				response.setHeader("content-type", "application/json");
				let descriptor: string | null = null;
				try {
					descriptor = ProjectDescriptorPath(readdirSync(ProjectRoot), process.env["CSE_EDITOR_DESCRIPTOR"]);
				} catch { /* No open project directory. */ }
				const ProjectFile = descriptor ? resolve(ProjectRoot, descriptor) : undefined;
				const rules = await ReadProjectEngineModules(ProjectFile);
				response.end(JSON.stringify({ ProjectFile, ...rules, Types: ReadTypeBodies(ProjectRoot, EngineComponents, rules.EngineModules) }));
			});
			server.middlewares.use("/cse-text", (request, response) => {
				if (request.method === "POST") {
					ReadJson(request, (body) => {
						const result = typeof body.Path === "string" && typeof body.Text === "string" && typeof body.Expected === "string"
							? WriteProjectText(ProjectRoot, body.Path, body.Text, body.Expected)
							: { Error: "Reopen the file before saving.", Code: "denied" };
						response.statusCode = "Code" in result ? result.Code === "conflict" ? 409 : result.Code === "denied" ? 403 : 500 : 200;
						response.setHeader("content-type", "application/json");
						response.end(JSON.stringify(result));
					});
					return;
				}
				if (request.method !== "GET") {
					response.statusCode = 405;
					response.end();
					return;
				}
				const path = new URL(request.url ?? "", "http://127.0.0.1").searchParams.get("path") ?? "";
				const text = ReadProjectText(ProjectRoot, path);
				response.statusCode = text === null ? 404 : 200;
				response.setHeader("content-type", "text/plain; charset=utf-8");
				response.end(text ?? "");
			});
			server.middlewares.use("/cse-create", (request, response) => {
				ReadJson(request, (body) => {
					const path = typeof body.Path === "string" ? body.Path : "";
					const result = body.Folder === true
						? CreateNewFolder(ProjectRoot, path)
						: CreateNewFile(ProjectRoot, path, typeof body.Text === "string" ? body.Text : "");
					response.statusCode = "Code" in result
						? result.Code === "conflict" ? 409 : result.Code === "denied" ? 403 : 500
						: 200;
					response.setHeader("content-type", "application/json");
					response.end(JSON.stringify(result));
				});
			});
			server.middlewares.use("/cse-rename", (request, response) => {
				ReadJson(request, (body) => {
					const result = RenameProjectEntry(ProjectRoot, typeof body.Path === "string" ? body.Path : "", typeof body.Name === "string" ? body.Name : "");
					response.statusCode = "Code" in result ? result.Code === "conflict" ? 409 : result.Code === "denied" ? 403 : 500 : 200;
					response.setHeader("content-type", "application/json");
					response.end(JSON.stringify(result));
				});
			});
			server.middlewares.use("/cse-folders", (request, response) => {
				if (request.method === "GET") {
					const read = ReadFolderStore(ProjectRoot);
					response.setHeader("content-type", "application/json");
					if ("Error" in read) {
						response.statusCode = read.Code === "damaged" ? 422 : 500;
						response.end(JSON.stringify(read));
						return;
					}
					response.end(JSON.stringify(read.Store));
					return;
				}
				ReadJson(request, (body) => {
					const result = WriteFolderStore(ProjectRoot, {
						Next: typeof body.Next === "number" ? body.Next : 1,
						Folders: Array.isArray(body.Folders) ? body.Folders : [],
					});
					response.statusCode = "Code" in result
						? result.Code === "conflict" ? 409 : result.Code === "denied" ? 403 : 500
						: 200;
					response.setHeader("content-type", "application/json");
					response.end(JSON.stringify(result));
				});
			});
		},
	};
}

function ReadContentModels(root: string) {
	const models: { Path: string; Modified: number; Size: number }[] = [];
	const walk = (folder: string): void => {
		let entries;
		try { entries = readdirSync(join(root, folder), { withFileTypes: true }); }
		catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
			throw error;
		}
		for (const entry of entries) {
			if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
			const path = `${folder}/${entry.name}`;
			if (entry.isDirectory()) walk(path);
			else if (entry.isFile() && IsMapModelPath(path)) {
				const stat = statSync(join(root, path), { throwIfNoEntry: false });
				if (stat?.isFile()) models.push({ Path: path, Modified: stat.mtimeMs, Size: stat.size });
			}
		}
	};
	walk("Content");
	return models;
}

function ReadProject(root) {
	try {
		const files = [];
		const walk = (dir) => {
			for (const name of readdirSync(dir)) {
				if (name === "node_modules" || name.startsWith(".")) continue;
				const full = join(dir, name);
				if (statSync(full).isDirectory()) {
					walk(full);
					files.push(`${relative(root, full).replaceAll("\\", "/")}/`);
				} else files.push(relative(root, full).replaceAll("\\", "/"));
			}
		};
		walk(root);
		const descriptor = ProjectDescriptorPath(files, process.env["CSE_EDITOR_DESCRIPTOR"]);
		const parsed = descriptor ? JSON.parse(readFileSync(join(root, descriptor), "utf8")) : {};
		const project = descriptor ? ParseProject(JSON.stringify(parsed)) : undefined;
		return { ...ClassifyProject(files, parsed.Name || "Project"), ...(project && descriptor ? { ProjectFile: resolve(root, descriptor) } : {}), UiManifest: project?.Ui.Manifest, InputPaths: project?.Input.Manifests.map((entry) => entry.Path) };
	} catch {
		return { Name: "", Content: [], Source: [] };
	}
}

function ReadTypeBodies(project, engine, modules: readonly string[]) {
	const types = [];
	const take = (dir, language, isProject) => {
		const walk = (current) => {
			let entries = [];
			try { entries = readdirSync(current); }
			catch { return; }
			for (const name of entries) {
				if (name === "node_modules" || name.startsWith(".")) continue;
				const full = join(current, name);
				if (statSync(full).isDirectory()) walk(full);
				else if (language === "csharp" ? name.endsWith(".cs") : /\.(?:ts|js|mjs|cjs)$/.test(name)) {
					const path = relative(isProject ? project : engine, full).replaceAll("\\", "/");
					const category = isProject ? "Project" : path.includes("/") ? path.split("/")[0] : "Engine";
					const owner = language === "csharp" ? "CSharpScripting" : isProject ? null : ModuleOfFile(full);
					types.push(...TypeBodies(readFileSync(full, "utf8"), language).map((entry) => ({
						...entry, Category: category, ...(isProject ? { Path: path } : {}),
						...(owner && !modules.includes(owner) ? { Selectable: false } : {}),
					})));
				}
			}
		};
		walk(dir);
	};
	take(join(project, "Source"), "ts", true);
	take(join(project, "Source"), "csharp", true);
	take(engine, "ts", false);
	return types;
}

function ReadJson(request, done) {
	const chunks = [];
	request.on("data", (chunk) => chunks.push(chunk));
	request.on("end", () => {
		try { done(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
		catch { done({}); }
	});
}
