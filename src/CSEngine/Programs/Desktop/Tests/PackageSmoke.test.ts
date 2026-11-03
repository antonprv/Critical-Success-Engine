// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PackageApp } from "../Source/Main/Packager";
import { ProjectRunner, WriteElectronShell } from "../Source/Main/ProjectRunner";
import { CopyEngineIcons } from "../../../Core/BuildTools/EngineIcons";

// The packaging half of the smoke test (S6-07): a built site with the engine's Electron shell, packaged with
// electron-builder into CSE_PACKAGE_SMOKE_OUT. Scripts/SmokeExe.mjs (`pnpm smoke:exe`, Windows) runs it, then starts the
// executable on a bare machine itself: Electron started from inside a Vitest worker hangs, from plain Node it doesn't.
// Windows makes .exe files, Linux AppImages.
const Output = process.env["CSE_PACKAGE_SMOKE_OUT"];
const Platform = process.platform === "linux" ? "linux" : "win32";
const System = Platform === "linux" ? "Linux" : "Windows";

describe.runIf(Output !== undefined && (process.platform === "win32" || process.platform === "linux"))("a Desktop build to package", () => {
	it("becomes one executable", { timeout: 600_000 }, async () => {
		const shell = join(Output!, "Shell");
		const binaries = join(Output!, "Binaries", System, "Prod");
		const site = join(binaries, "Data");
		mkdirSync(site, { recursive: true });
		CopyEngineIcons(resolve(__dirname, "../../../Core/Assets"), site);
		writeFileSync(join(site, "index.html"), "<!doctype html><title>Smoke</title><p>The game would be here.</p>");
		WriteElectronShell(shell, "Smoke", { Site: site });
		const exe = await PackageApp({ App: shell, Output: binaries, Name: "Smoke", Id: "com.criticalsuccess.smoke", Platform });
		expect(existsSync(exe)).toBe(true);
		writeFileSync(join(Output!, "exe.txt"), exe);
	});

	it("a program made from the Program template becomes one executable too (built with the tools' runner)", { timeout: 900_000 }, async () => {
		// The template as the Project Manager copies it: its name where it says TemplateProject.
		const project = join(Output!, "Hello");
		cpSync(resolve(__dirname, "../../../../Templates/Program"), project, { recursive: true });
		renameSync(join(project, "TemplateProject.cseproject"), join(project, "Hello.cseproject"));
		const file = join(project, "Hello.cseproject");
		writeFileSync(file, readFileSync(file, "utf8").replaceAll("TemplateProject", "Hello"));
		const runner = new ProjectRunner({ CoreDirectory: resolve(__dirname, "../../../Core"), Open: () => undefined });
		const built = await runner.Build(file, System, "Prod");
		expect(built.Executable && existsSync(built.Executable)).toBe(true);
		// The Babylon UI theme is allowed; renderer packages, workers and physics are not.
		const assets = join(resolve(built.Directory, "../../../Intermediate/Shell", System, "Prod"), "assets");
		const engine = readdirSync(assets).filter((name) => /@babylonjs|BABYLON\.|GameLogicWorker|PhysicsWorld|PhysicsBridge|physics-wasm/.test(readFileSync(join(assets, name), "latin1")));
		expect(engine).toEqual([]);
		expect(existsSync(join(assets, "../physics-wasm"))).toBe(false);
		writeFileSync(join(Output!, "program-exe.txt"), built.Executable!);
	});
});
