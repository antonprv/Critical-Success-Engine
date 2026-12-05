// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FScriptCatalogEntry } from "../../../../CSEngine/Core/Source/Engine/Projects/ProjectScriptCatalogStatus";
import { expect, it } from "vitest";
import { CSSceneEditorSession } from "../../../Modules/SceneEdit/Source/Session";
import { EditorTypeLibraryUrl, ProjectScriptTypeBodies } from "../Source/EditorProjectScriptTypes";

it("maps last-good declarations to selectable project types without source reads", () => {
	const entry: FScriptCatalogEntry = {
		Name: "CBody", File: "C:/Moon/Source/Body.ts", Path: "Source/Body.ts",
		Export: "BodyAlias", Module: "Game", Text: "export class CBody extends CComponent {}",
		DisplayName: "Body", ScriptAliases: ["BodyAlias", "LegacyBody"],
		bRequiresTransform: false, bOwnsPhysicsBody: true, RenderOwnership: "Mesh Renderer",
	};
	expect(ProjectScriptTypeBodies([entry])).toEqual([expect.objectContaining({
		Name: "CBody", Language: "ts", Text: entry.Text, Category: "Project",
		Path: "Source/Body.ts", Selectable: true, DisplayName: "Body",
		ScriptAliases: ["BodyAlias", "LegacyBody"], bRequiresTransform: false,
		bOwnsPhysicsBody: true, RenderOwnership: "Mesh Renderer",
		Icon: expect.any(String), Subsystem: expect.any(String),
	})]);
});

it("copies explicit script vector defaults into editor type metadata", () => {
	const entry: FScriptCatalogEntry = {
		Name: "CProbe", File: "C:/Moon/Source/Probe.ts",
		Export: "CProbe", Module: "Game",
		Text: "export class CProbe extends CComponent {}",
		VectorFields: ["Offset"],
		Vector2Fields: ["Planar"],
		VectorDefaults: [
			{ Name: "Offset", Axes: { X: 1, Y: 2, Z: 3 } },
			{ Name: "Planar", Axes: { X: -4, Y: 2 } },
		],
	};

	expect(ProjectScriptTypeBodies([entry])).toEqual([
		expect.objectContaining({
			VectorFields: entry.VectorFields,
			Vector2Fields: entry.Vector2Fields,
			VectorDefaults: entry.VectorDefaults,
		}),
	]);
});

it("copies script slider bounds and display hints into editor type metadata", () => {
	const entry: FScriptCatalogEntry = {
		Name: "CProbe", File: "C:/Moon/Source/Probe.ts",
		Export: "CProbe", Module: "Game",
		Text: "export class CProbe extends CComponent {}",
		ExposedFields: [
			{ Name: "Speed", Slider: { Minimum: 0, Maximum: 10 } },
			{ Name: "Custom", DisplayHint: "Vector2" },
		],
	};

	expect(ProjectScriptTypeBodies([entry])).toEqual([
		expect.objectContaining({ ExposedFields: entry.ExposedFields }),
	]);
});

it("copies canonical exposed field names into editor type metadata", () => {
	const entry: FScriptCatalogEntry = {
		Name: "CProbe", File: "C:/Moon/Source/Probe.ts",
		Export: "CProbe", Module: "Game",
		Text: "export class CProbe extends CComponent {}",
		ExposedFields: [
			{ Name: "Plain" },
			{ Name: "Renamed", ExposedName: "Saved Name" },
		],
	};

	expect(ProjectScriptTypeBodies([entry])).toEqual([
		expect.objectContaining({
			ExposedFields: entry.ExposedFields,
		}),
	]);
});

it("uses the last-good file path when optional catalog metadata is absent", () => {
	const entry: FScriptCatalogEntry = {
		Name: "CPlain", File: "C:/Moon/Source/Plain.ts", Export: "CPlain",
		Module: "Game", Text: "export class CPlain extends CComponent {}",
	};
	expect(ProjectScriptTypeBodies([entry])).toEqual([expect.objectContaining({
		Name: "CPlain", Path: entry.File, Category: "Project", Selectable: true,
		Icon: expect.any(String), Subsystem: expect.any(String),
	})]);
});

it("trusts compiler-selected descendants through imported or non-exported bases, without adding unrelated classes from method text", () => {
	const session = new CSSceneEditorSession('Ent("Object", [])', "", "");
	const entry: FScriptCatalogEntry = {
		Name: "CChild", File: "C:/Moon/Source/Child.ts", Export: "CChild",
		Module: "Game", Text: "export class CChild extends ImportedBase { Run() { class CFake extends CComponent {} } }",
		bRequiresTransform: false,
	};
	session.SetTypes(ProjectScriptTypeBodies([entry]));
	expect(session.Catalog.map(kind => kind.Name)).toEqual(["CChild"]);
	expect(session.Add("CChild")).toBe("CChild added");
});

it("requests only base types for Desktop catalogs and preserves the direct-browser fallback", () => {
	const host = { ReadGameScriptCatalog: async () => null };
	expect(EditorTypeLibraryUrl("Moon", host)).toBe("/cse-types.json?base=1");
	expect(EditorTypeLibraryUrl("Moon", {})).toBe("/cse-types.json");
	expect(EditorTypeLibraryUrl(null, host)).toBe("/cse-types.json");
	expect(EditorTypeLibraryUrl()).toBe("/cse-types.json");
});

it("keeps managed metadata unavailable when its module is disabled and no source hint exists", () => {
	const fullName = "Game.Scripts.CManaged";
	const managed = [{
		Name: "CManaged", FullName: fullName, DisplayName: null,
		ScriptAliases: ["CManaged"], Members: [], SourceLocations: [],
	}];
	const [type] = ProjectScriptTypeBodies([], managed, ["Engine"]);
	expect(type).toMatchObject({
		Name: fullName, MapKey: fullName, DisplayName: "CManaged",
		Language: "csharp", Selectable: false, UnavailableModule: "CSharpScripting",
		bCompilerComponent: true, Members: [],
	});
	expect(type).not.toHaveProperty("Path");
	const session = new CSSceneEditorSession({
		Entities: [{ Name: "Object", Components: [] }],
	});
	session.SetTypes([type!]);
	expect(session.Add(fullName)).toContain("requires the disabled CSharpScripting module");
	expect(session.Scene.Entities[0]!.Components).toEqual([]);
});
