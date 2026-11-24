/** @vitest-environment node */
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { ReadProjectModuleSelection, WriteProjectModuleSelection } from "../Source/ProjectModuleSelectionHost";

it("edits only the requested runtime module and keeps unsupported modules in the selector", async () => {
	const root = mkdtempSync(join(tmpdir(), "cse-module-selection-"));
	onTestFinished(() => rmSync(root, { recursive: true, force: true }));
	const source = join(root, "Source");
	mkdirSync(source);
	const descriptor = join(root, "World.cseproject");
	writeFileSync(descriptor, JSON.stringify({
		FileVersion: 1, Name: "World", Modules: [
			{ Name: "Game", Entry: "Source/Game.ts", Primary: true },
			{ Name: "Shared", Entry: "Source/Shared.ts" },
			{ Name: "Conditional", Entry: "Source/Conditional.ts" },
			{ Name: "Common", Entry: "Source/Common.ts", Rules: "Source/Combined.Build.ts" },
			{ Name: "Other", Entry: "Source/Other.ts", Rules: "Source/Combined.Build.ts" },
			{ Name: "Tools", Entry: "Source/Tools.ts", Type: "Editor" },
		],
	}));
	const original = 'export default { PrivateDependencies: [] };\n';
	writeFileSync(join(source, "Game.Build.ts"), original);
	writeFileSync(join(source, "Shared.Build.ts"), original);
	writeFileSync(join(source, "Conditional.Build.ts"), 'export default () => ({});\n');
	writeFileSync(join(source, "Combined.Build.ts"), original);

	expect(await ReadProjectModuleSelection(descriptor, [])).toMatchObject({
		Modules: ["Game", "Shared", "Conditional", "Common", "Other"], Active: "Game",
	});
	expect(await ReadProjectModuleSelection(descriptor, [], "Conditional")).toMatchObject({
		Active: "Conditional", Message: expect.stringContaining("Code"),
	});
	expect(await ReadProjectModuleSelection(descriptor, [], "Tools")).toHaveProperty("Error");
	expect(await ReadProjectModuleSelection(descriptor, [], "Common")).toMatchObject({
		Active: "Common", Message: expect.stringContaining("share this rules file"),
	});
	expect(await WriteProjectModuleSelection(descriptor, [], {
		Module: "Common", Path: "Source/Combined.Build.ts", Expected: original, Selected: ["NavAir"],
	})).toHaveProperty("Error");
	expect(readFileSync(join(source, "Combined.Build.ts"), "utf8")).toBe(original);
	expect(await WriteProjectModuleSelection(descriptor, [], {
		Module: "Shared", Path: "Source/Game.Build.ts", Expected: original, Selected: ["NavAir"],
	})).toHaveProperty("Code", "conflict");
	expect(await WriteProjectModuleSelection(descriptor, [], {
		Module: "Shared", Path: "Source/Shared.Build.ts", Expected: original, Selected: ["NavAir"],
	})).toEqual({ Path: "Source/Shared.Build.ts" });
	expect(readFileSync(join(source, "Game.Build.ts"), "utf8")).toBe(original);
	expect(readFileSync(join(source, "Shared.Build.ts"), "utf8")).toContain('["NavAir"]');
	expect(await ReadProjectModuleSelection(descriptor, [], "Game")).toMatchObject({
		Selection: { Choices: expect.arrayContaining([{ Name: "NavAir", Direct: false, Required: true }]) },
	});
});
