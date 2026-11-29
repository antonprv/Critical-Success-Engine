// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CopyWithDependencies, PlanDependencies } from "../Scripts/CopyWithDependencies.mjs";

let sandbox: string;
let workspace: string;
let output: string;
beforeEach(() => {
	sandbox = mkdtempSync(join(tmpdir(), "cse-dependency-"));
	workspace = join(sandbox, "workspace");
	output = join(sandbox, "standalone");
});
afterEach(() => rmSync(sandbox, { recursive: true, force: true }));

function PackageAt(base: string, name: string, version: string, dependencies: Record<string, string> = {}, body = "", extras: Record<string, unknown> = {}): string {
	const dir = join(base, "node_modules", name);
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "package.json"), JSON.stringify({ name, version, main: "index.cjs", dependencies, ...extras }));
	writeFileSync(join(dir, "index.cjs"), body || "module.exports=" + JSON.stringify(version));
	return dir;
}

function Load(name: string): unknown {
	return createRequire(join(output, "package.json"))(name);
}

describe("standalone tool dependency copying", () => {
	it("preserves different versions and follows nested package dependencies to the workspace root", () => {
		PackageAt(workspace, "tool", "1.0.0", { "fs-extra": "^11", "@scope/adapter": "^1" }, "module.exports=[require('fs-extra'),require('@scope/adapter')]");
		PackageAt(workspace, "fs-extra", "11.0.0");
		const adapter = PackageAt(workspace, "@scope/adapter", "1.0.0", { "fs-extra": "^9" }, "module.exports=require('fs-extra')");
		PackageAt(adapter, "fs-extra", "9.0.0", { "at-least-node": "^1" }, "module.exports=[9,require('at-least-node')]");
		PackageAt(workspace, "at-least-node", "1.0.0");
		CopyWithDependencies(["tool"], workspace, output);
		expect(existsSync(join(output, "node_modules", "at-least-node", "package.json"))).toBe(true);
		expect(Load("tool")).toEqual(["11.0.0", [9, "1.0.0"]]);
	});

	it("does not flatten a nested version when it is discovered before a hoisted version", () => {
		PackageAt(workspace, "tool", "1.0.0", { adapter: "^1", shared: "^2" }, "module.exports=[require('adapter'),require('shared')]");
		const adapter = PackageAt(workspace, "adapter", "1.0.0", { shared: "^1" }, "module.exports=require('shared')");
		PackageAt(adapter, "shared", "1.0.0");
		PackageAt(workspace, "shared", "2.0.0");
		CopyWithDependencies(["tool"], workspace, output);
		expect(Load("tool")).toEqual(["1.0.0", "2.0.0"]);
	});

	it("preserves shared hoisted dependencies and terminates cycles", () => {
		PackageAt(workspace, "tool", "1.0.0", { a: "^1", b: "^1" }, "module.exports=[require('a'),require('b')]");
		PackageAt(workspace, "a", "1.0.0", { b: "^1" }, "module.exports=require('b')");
		PackageAt(workspace, "b", "1.0.0", { a: "^1" }, "module.exports={marker:'shared'}");
		CopyWithDependencies(["tool"], workspace, output);
		const values = Load("tool") as unknown[];
		expect(values[0]).toEqual({ marker: "shared" });
		expect(values[0]).toBe(values[1]);
	});

	it("copies installed optional dependencies and tolerates absent optional packages", () => {
		PackageAt(workspace, "tool", "1.0.0", { absent: "^1" }, "module.exports=require('present')", { optionalDependencies: { absent: "^1", present: "^1" } });
		PackageAt(workspace, "present", "1.0.0");
		CopyWithDependencies(["tool"], workspace, output);
		expect(Load("tool")).toBe("1.0.0");
		expect(existsSync(join(output, "node_modules", "absent"))).toBe(false);
	});

	it("rejects an unresolved required dependency instead of generating a broken package", () => {
		PackageAt(workspace, "tool", "1.0.0", { missing: "^1" });
		expect(() => CopyWithDependencies(["tool"], workspace, output)).toThrow(/missing/);
		expect(existsSync(join(output, "node_modules", "tool"))).toBe(false);
	});

	it("copies installed peers and tolerates optional peers absent on this platform", () => {
		PackageAt(workspace, "tool", "1.0.0", {}, "module.exports=require('peer')", {
			peerDependencies: { peer: "^1", absent: "^1" },
			peerDependenciesMeta: { absent: { optional: true } },
		});
		PackageAt(workspace, "peer", "1.0.0");
		CopyWithDependencies(["tool"], workspace, output);
		expect(Load("tool")).toBe("1.0.0");
		expect(existsSync(join(output, "node_modules", "absent"))).toBe(false);
	});

	it("rejects incompatible workspace overlays before copying any files", () => {
		const desktop = join(workspace, "Desktop");
		PackageAt(desktop, "tool", "1.0.0", { shared: "^1", adapter: "^1" });
		PackageAt(desktop, "shared", "1.0.0");
		PackageAt(workspace, "adapter", "1.0.0", { shared: "^2" });
		PackageAt(workspace, "shared", "2.0.0");
		expect(() => CopyWithDependencies(["tool"], desktop, output)).toThrow(/Conflicting package placement/);
		expect(existsSync(join(output, "node_modules"))).toBe(false);
	});

	it("preserves resolution and shared identity under reordered roots and versioned nested graphs", () => {
		for (let seed = 0; seed < 12; seed++) {
			const source = join(workspace, String(seed));
			const destination = join(output, String(seed));
			PackageAt(source, "shared", "3.0.0", {}, "module.exports={version:3}");
			PackageAt(source, "leaf", "1.0.0", {}, "module.exports={marker:'one instance'}");
			const roots = ["alpha", "beta", "gamma"];
			for (let i = 0; i < roots.length; i++) {
				const name = roots[i]!;
				const local = (seed + i) % 3 !== 0;
				const deps = local ? { leaf: "^1", shared: "^1" } : { shared: "^3", leaf: "^1" };
				const owner = PackageAt(source, name, "1.0.0", deps, "module.exports=[require('shared'),require('leaf')]");
				if (local) PackageAt(owner, "shared", "1." + i + ".0", { leaf: "^1" }, "module.exports={version:" + (10 + i) + ",leaf:require('leaf')}");
			}
			const order = seed % 2 ? [...roots].reverse() : roots;
			const first = PlanDependencies(order, source, destination);
			const second = PlanDependencies([...order].reverse(), source, destination);
			const locations = (plan: { source: string; target: string }[]) => plan.map(p => p.target + "=" + p.source).sort();
			expect(locations(first)).toEqual(locations(second));
			CopyWithDependencies(order, source, destination);
			const sourceRequire = createRequire(join(source, "package.json"));
			const targetRequire = createRequire(join(destination, "package.json"));
			const sharedLeaf = targetRequire("leaf");
			for (const name of roots) {
				const expected = sourceRequire(name);
				const actual = targetRequire(name);
				expect(actual).toEqual(expected);
				expect(actual[1]).toBe(sharedLeaf);
				if (actual[0].leaf) expect(actual[0].leaf).toBe(sharedLeaf);
			}
		}
	});

	it("rejects an unresolved root package", () => {
		expect(() => CopyWithDependencies(["missing-tool"], workspace, output)).toThrow(/missing-tool/);
	});
});
