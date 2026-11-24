import { expect, it } from "vitest";
import { SummarizeProjectModules } from "../Source/ProjectModuleSummary";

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
