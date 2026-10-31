// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// Build and package the engine tools, with all Electron dependencies inside.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const engine = resolve(desktop, "../..");
const require = createRequire(import.meta.url);
const { PackageApp, PackageInWsl } = await createJiti(import.meta.url).import("../Source/Main/Packager.ts");
// Programs: ProjectManager, UIDesigner, Profiler, CSTables (the table editor, Programs/TableEditor).
// Systems: --windows, --linux or --all (both); this system's own by default.
const Programs = ["ProjectManager", "UIDesigner", "Profiler", "CSTables"];
const Standalone = { Profiler: "Programs/Profiler/Profiler.cseproject", CSTables: "Programs/TableEditor/TableEditor.cseproject" };
const platforms = process.argv.includes("--all") ? ["win32", "linux"]
	: [process.argv.includes("--windows") ? "win32" : null, process.argv.includes("--linux") ? "linux" : null].filter(Boolean);
if (platforms.length === 0) platforms.push(process.platform === "win32" ? "win32" : "linux");
const names = process.argv.filter((arg) => Programs.includes(arg));
const targets = names.length ? names : Programs;
const stage = join(engine, "Intermediate", "Programs");
const output = join(engine, "Binaries", "Programs");
mkdirSync(output, { recursive: true });

function Vite(cwd, args = [], env = {}) {
	const result = spawnSync(process.execPath, [join(dirname(require.resolve("vite/package.json")), "bin/vite.js"), "build", ...args], {
		cwd, env: { ...process.env, ...env }, stdio: "inherit", windowsHide: true,
	});
	if (result.status !== 0) throw new Error(`Build failed in ${cwd}: ${result.error?.message ?? result.status}`);
}

if (targets.some((name) => !(name in Standalone))) {
	for (const module of ["ProjectBrowser", "UIDesigner"]) Vite(join(engine, "Modules", "Editor", module));
	Vite(desktop);
	Vite(desktop, ["--mode", "preload"]);
}

/** A package and everything it needs at run time (dependencies, recursively) copied into <destination>/node_modules. */
function CopyWithDependencies(roots, destination) {
	const seen = new Set();
	const find = (name, from) => {
		for (let dir = from; ; dir = dirname(dir)) {
			const candidate = join(dir, "node_modules", name);
			if (existsSync(join(candidate, "package.json"))) return candidate;
			if (dirname(dir) === dir) return null;
		}
	};
	const walk = (name, from) => {
		if (seen.has(name)) return;
		const dir = find(name, from);
		if (!dir) return;
		seen.add(name);
		cpSync(dir, join(destination, "node_modules", name), { recursive: true });
		const { dependencies = {} } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
		for (const dependency of Object.keys(dependencies)) walk(dependency, dir);
	};
	for (const root of roots) walk(root, desktop);
}

const failures = [];
for (const name of targets) {
	const app = join(stage, `${name}Package`);
	mkdirSync(app, { recursive: true });
	if (name in Standalone) {
		for (const mode of [[], ["--mode", "main"], ["--mode", "preload"]]) {
			Vite(join(engine, "Modules/Engine/Program"), ["--configLoader", "runner", "--config", "Build/vite.program.config.ts", ...mode], {
				CSE_PROJECT: join(engine, Standalone[name]), CSE_OUT_DIR: app, CSE_CONFIGURATION: "Dev",
			});
		}
	} else {
		for (const module of ["ProjectBrowser", "UIDesigner"]) cpSync(join(engine, "Intermediate/Modules/Editor", module), join(app, "Modules/Editor", module), { recursive: true });
		cpSync(join(stage, "Desktop"), join(app, "Programs/Desktop"), { recursive: true });
		// The program builds games with electron-builder: it carries it (outside the archive, as it runs tools from its folder).
		CopyWithDependencies(["electron-builder"], app);
		writeFileSync(join(app, "main.cjs"), `${name === "UIDesigner" ? 'process.argv.push("--ui-designer");' : ""}\nrequire("./Programs/Desktop/main.cjs");\n`);
		writeFileSync(join(app, "package.json"), JSON.stringify({ name: name.toLowerCase(), productName: name, version: "1.0.0", main: "main.cjs" }));
	}
	for (const platform of platforms) {
		const options = {
			App: app, Output: output, Name: name, Id: `com.criticalsuccess.${name.toLowerCase()}`, Platform: platform,
			...(name in Standalone ? {} : { Unpack: ["node_modules/**"] }),
		};
		try {
			console.log(await (platform === "linux" && process.platform === "win32" ? PackageInWsl(options) : PackageApp(options)));
		} catch (error) {
			// With one system asked for, a failure fails the build; with both, the other system's one is a warning.
			if (platforms.length === 1 || platform === (process.platform === "win32" ? "win32" : "linux")) throw error;
			failures.push(`${name} (${platform}): ${error instanceof Error ? error.message.split("\n")[0] : error}`);
		}
	}
}
for (const failure of failures) console.warn(`WARNING: not packaged - ${failure}`);
