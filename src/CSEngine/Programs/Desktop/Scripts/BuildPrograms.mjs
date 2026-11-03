// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// Build and package the engine tools, with all Electron dependencies inside.
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const engine = resolve(desktop, "../..");
const require = createRequire(import.meta.url);
const { PackageApp, PackageInWsl } = await createJiti(import.meta.url).import("../Source/Main/Packager.ts");
const { CopyEngineIcons } = await createJiti(import.meta.url).import("../../../Core/BuildTools/EngineIcons.ts");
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

const viteBin = join(dirname(require.resolve("vite/package.json")), "bin/vite.js");

function Vite(cwd, args = [], env = {}) {
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [viteBin, "build", ...args], {
			cwd, env: { ...process.env, ...env }, stdio: "inherit", windowsHide: true,
		});
		child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`Build failed in ${cwd}: ${code ?? "missing"}`))));
	});
}

const scriptPath = fileURLToPath(import.meta.url);
const platformArgs = process.argv.filter((arg) => arg === "--all" || arg === "--windows" || arg === "--linux");

/** One program, after its folder is ready. A child process: electron-builder shares process.noAsar. */
function PackageChild(name) {
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [scriptPath, "--package-only", name, ...platformArgs], { stdio: "inherit", windowsHide: true });
		child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${name} was not packaged (${code ?? "missing"})`))));
	});
}

async function Prepare(name) {
	const app = join(stage, `${name}Package`);
	if (dirname(app) !== stage) throw new Error("The package folder must stay inside the staging directory");
	rmSync(app, { recursive: true, force: true });
	mkdirSync(app, { recursive: true });
	if (name in Standalone) {
		for (const mode of [[], ["--mode", "main"], ["--mode", "preload"]]) {
			await Vite(join(engine, "Modules/Engine/Program"), ["--configLoader", "runner", "--config", "Build/vite.program.config.ts", ...mode], {
				CSE_PROJECT: join(engine, Standalone[name]), CSE_OUT_DIR: app, CSE_CONFIGURATION: "Dev",
			});
		}
		return;
	}
	for (const module of ["ProjectBrowser", "UIDesigner"]) cpSync(join(engine, "Intermediate/Modules/Editor", module), join(app, "Modules/Editor", module), { recursive: true });
	cpSync(join(stage, "Desktop"), join(app, "Programs/Desktop"), { recursive: true });
	CopyEngineIcons(join(engine, "Core/Assets"), app);
	// The program builds games with electron-builder: it carries it (outside the archive, as it runs tools from its folder).
	CopyWithDependencies(["electron-builder"], app);
	writeFileSync(join(app, "main.cjs"), `${name === "UIDesigner" ? 'process.argv.push("--ui-designer");' : ""}\nrequire("./Programs/Desktop/main.cjs");\n`);
	writeFileSync(join(app, "package.json"), JSON.stringify({ name: name.toLowerCase(), productName: name, version: "1.0.0", main: "main.cjs" }));
}

async function PackagePrepared(name) {
	const app = join(stage, `${name}Package`);
	const packing = join(output, "packing", name);
	mkdirSync(packing, { recursive: true });
	const failures = [];
	for (const platform of platforms) {
		const options = {
			App: app, Output: packing, Name: name, Id: `com.criticalsuccess.${name.toLowerCase()}`, Platform: platform,
			...(name in Standalone ? {} : { RuntimeModules: join(app, "node_modules") }),
		};
		try {
			const made = await (platform === "linux" && process.platform === "win32" ? PackageInWsl(options) : PackageApp(options));
			const suffix = platform === "linux" ? ".AppImage" : ".exe";
			const finalPath = join(output, `${name}${suffix}`);
			rmSync(finalPath, { force: true });
			renameSync(made, finalPath);
			console.log(finalPath);
		} catch (error) {
			// With one system asked for, a failure fails the build; with both, the other system's one is a warning.
			if (platforms.length === 1 || platform === (process.platform === "win32" ? "win32" : "linux")) throw error;
			failures.push(`${name} (${platform}): ${error instanceof Error ? error.message.split("\n")[0] : error}`);
		}
	}
	rmSync(packing, { recursive: true, force: true });
	for (const failure of failures) console.warn(`WARNING: not packaged - ${failure}`);
}

if (process.argv.includes("--package-only")) {
	for (const name of targets) await PackagePrepared(name);
} else {
	if (targets.some((name) => !(name in Standalone))) {
		await Vite(join(engine, "Modules", "Editor", "ProjectBrowser"));
		await Vite(join(engine, "Modules", "Editor", "UIDesigner"));
		await Vite(desktop);
		await Vite(desktop, ["--mode", "preload"]);
	}
	for (const name of targets) await Prepare(name);
	const failed = [];
	for (const name of targets) {
		try {
			await PackageChild(name);
		} catch (error) {
			failed.push(name);
			console.warn(error instanceof Error ? error.message : error);
		}
	}
	if (failed.length > 0) {
		console.warn(`Retrying ${failed.join(", ")}`);
		for (const name of failed) await PackageChild(name);
	}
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
