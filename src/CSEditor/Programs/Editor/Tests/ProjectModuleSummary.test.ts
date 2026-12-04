// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { ParseProject } from "../../../../CSEngine/Core/Source/Engine/Projects/ProjectDescriptor";
import { ProjectKindOf, SummarizeProjectModules } from "../Source/ProjectModuleSummary";

it("treats a legacy project descriptor as a Game", () => {
	const project = ParseProject(JSON.stringify({ Name: "Moon" }));
	expect(ProjectKindOf(project)).toBe("Game");
});

it("preserves the Program kind from the project descriptor", () => {
	const project = ParseProject(JSON.stringify({ Name: "Tools", Kind: "Program" }));
	expect(ProjectKindOf(project)).toBe("Program");
});

it("groups enabled engine modules by whether the project declares them", () => {
	const rules = {
		Engine: new Map(),
		Project: new Map([
			["Game", { Public: ["MapPhysics", "CSRender"], Private: ["BakedLighting"], File: null }],
			["Tools", { Public: [], Private: ["MapPhysics"], File: null }],
		]),
		Plugins: new Map([
			["AddOn/Runtime", { Public: ["NavAir"], Private: [], File: null }],
		]),
		EnabledEngine: ["Engine", "Physics", "CSRender", "NavAir", "MapPhysics", "BakedLighting"],
	};
	expect(SummarizeProjectModules(rules)).toEqual({
		Required: ["Engine", "CSRender"],
		Direct: ["MapPhysics", "BakedLighting"],
		Indirect: ["Physics", "NavAir"],
	});
});
