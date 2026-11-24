import { expect, it } from "vitest";
import { ReadModuleSelection, UpdateModuleSelection } from "../Source/ProjectModuleSelection";

it("changes only selected private dependencies and preserves other authored rules", () => {
	const text = "// Owner notes\nexport default { PublicDependencies: ['NavAir'], PrivateDependencies: ['Physics', 'Shared'] } satisfies ModuleRules;\n";
	expect(ReadModuleSelection(text)).toEqual({ Public: ["NavAir"], Private: ["Physics", "Shared"] });
	expect(UpdateModuleSelection(text, ["BakedLighting"], ["Physics", "BakedLighting"]))
		.toBe("// Owner notes\nexport default { PublicDependencies: ['NavAir'], PrivateDependencies: [\"Shared\",\"BakedLighting\"] } satisfies ModuleRules;\n");
	expect(UpdateModuleSelection(text, ["Physics"], ["Physics", "BakedLighting"])).toBe(text);
	expect(UpdateModuleSelection(text, ["Unknown"], ["Physics"])).toBeUndefined();
	expect(UpdateModuleSelection("export default {\n\tPublicDependencies: ['Engine'],\n};\n", ["NavAir"], ["NavAir"]))
		.toBe("export default {\n\tPrivateDependencies: [\"NavAir\"],\n\tPublicDependencies: ['Engine'],\n};\n");
});

it("leaves conditional, computed and commented dependency rules for Code", () => {
	for (const text of [
		'const rules = {};',
		'export = { PrivateDependencies: ["Physics"] };',
		'export default () => ({ PrivateDependencies: ["Physics"] });',
		'export default { ...base, PrivateDependencies: ["Physics"] };',
		'export default { ["PrivateDependencies"]: ["Physics"] };',
		'export default { PrivateDependencies: Physics };',
		'export default { PrivateDependencies: [Physics] };',
		'export default { PrivateDependencies: [], PrivateDependencies: ["Physics"] };',
		'export default { PrivateDependencies: [/* required by tests */ "Physics"] };',
	]) {
		expect(ReadModuleSelection(text)).toBeUndefined();
		expect(UpdateModuleSelection(text, ["NavAir"], ["NavAir"])).toBeUndefined();
	}
});

it("edits a literal wrapped in an assertion and preserves single-line source", () => {
	const text = "export default ({ 'PublicDependencies': ['NavAir'] } as ModuleRules);";
	expect(UpdateModuleSelection(text, ["Physics"], ["Physics"]))
		.toBe('export default ({ PrivateDependencies: ["Physics"], \'PublicDependencies\': [\'NavAir\'] } as ModuleRules);');
});
