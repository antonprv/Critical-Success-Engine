import { spawnSync } from "node:child_process";
import { isAbsolute, join } from "node:path";
import { describe, expect, it } from "vitest";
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
});
