import { spawnSync } from "node:child_process";
import { isAbsolute, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ResolveProjectToolchain, SpawnProjectProcess } from "../Source/Main/ProjectToolchain";

describe("CSE project toolchain", () => {
	it("pins the actual Node and pnpm executables without changing the parent environment", () => {
		const env = { ...process.env };
		const original = { ...env };
		const tools = ResolveProjectToolchain(env, process.cwd());

		expect(isAbsolute(tools.NodePath)).toBe(true);
		expect(isAbsolute(tools.PnpmPath)).toBe(true);
		expect(spawnSync(tools.NodePath, ["--version"], { env: tools.Env, encoding: "utf8" }).stdout.trim()).toBe("v24.21.0");
		expect(spawnSync(tools.PnpmPath, ["--version"], { env: tools.Env, encoding: "utf8" }).stdout.trim()).toBe("12.4.1");
		expect(spawnSync("node", ["--version"], { env: tools.Env, encoding: "utf8" }).stdout.trim()).toBe("v24.21.0");
		expect(env).toEqual(original);
	});

	it("rejects an invalid explicit Node home rather than silently using the ambient toolchain", () => {
		const env = { ...process.env, CSE_NODE_HOME: join(process.cwd(), "nonexistent-node-home") };

		expect(() => ResolveProjectToolchain(env, process.cwd())).toThrow(/CSE requires Node/);
	});

	it("launches pnpm through the production process wrapper", async () => {
		const output = await new Promise<string>((resolve, reject) => {
			const child = SpawnProjectProcess("pnpm", ["--version"], { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"] });
			let text = "";
			child.stdout?.on("data", (chunk: Buffer) => { text += chunk.toString(); });
			child.once("error", reject);
			child.once("exit", (code) => code === 0 ? resolve(text.trim()) : reject(new Error(`pnpm exited with ${code}`)));
		});

		expect(output).toBe("12.4.1");
	});

	it("validates alternate installations, rejects bad versions and shims, and supports both host platforms", async () => {
		vi.resetModules();
		const originalPlatform = Object.getOwnPropertyDescriptor(process, "platform")!;
		const root = join(process.cwd(), "toolchain-fixture");
		const node = join(root, "node-home");
		const pnpm = join(root, "pnpm-home");
		const fakeSpawn = vi.fn();
		vi.doMock("node:fs", async () => {
			const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
			return { ...actual, existsSync: (file: string) => !file.includes("missing"), realpathSync: (file: string) => file };
		});
		vi.doMock("node:child_process", async () => {
			const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process");
			return {
				...actual,
				spawn: fakeSpawn,
				spawnSync: (file: string) => ({
					status: file.includes("wrong-node") ? 1 : 0,
					stdout: /[\\/]pnpm(?:\.exe)?$/.test(file)
						? (file.includes("wrong-pnpm") ? "11.0.0" : "12.4.1")
						: "v24.21.0",
				}),
			};
		});
		try {
			const { ResolveProjectToolchain: Resolve, SpawnProjectProcess: Spawn } = await import("../Source/Main/ProjectToolchain");
			Object.defineProperty(process, "platform", { value: "win32" });
			for (const [nodeHome, pnpmHome] of [
				[join(root, "wrong-node"), pnpm],
				[node, join(root, "wrong-pnpm")],
				[node, join(root, "missing")],
				[join(root, ".nodejs"), pnpm],
				[node, join(root, ".shim")],
			]) {
				expect(() => Resolve({ CSE_NODE_HOME: nodeHome, CSE_PNPM_HOME: pnpmHome }, root)).toThrow(/CSE requires Node/);
			}
			const alternate = Resolve({ NVM_HOME: root, NVM_DIR: root, Path: root }, root);
			expect(alternate.NodePath).toBe(join(root, "v24.21.0", "node.exe"));
			expect(alternate.Env.Path).toContain(root);

			Object.defineProperty(process, "platform", { value: "linux" });
			const linux = Resolve({ CSE_NODE_HOME: node, CSE_PNPM_HOME: pnpm, OTHER: "keep" }, root);
			expect(linux.NodePath).toBe(join(node, "node"));
			expect(linux.PnpmPath).toBe(join(pnpm, "pnpm"));
			expect(linux.Env.OTHER).toBe("keep");
			expect(linux.Env.PATH).toContain(node);

			Spawn("other", ["arg"], {});
			expect(fakeSpawn).toHaveBeenLastCalledWith("other", ["arg"], {});
			Spawn("pnpm", ["--version"], { env: { CSE_NODE_HOME: node, CSE_PNPM_HOME: pnpm } });
			expect(fakeSpawn).toHaveBeenLastCalledWith(join(pnpm, "pnpm"), ["--version"], expect.objectContaining({ shell: false }));
		} finally {
			Object.defineProperty(process, "platform", originalPlatform);
			vi.doUnmock("node:fs");
			vi.doUnmock("node:child_process");
			vi.resetModules();
		}
	});
});
