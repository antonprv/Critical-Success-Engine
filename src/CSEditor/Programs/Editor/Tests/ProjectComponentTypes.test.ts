// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { expect, it } from "vitest";
import { ReadComponentLibrary, ReadTypeBodies } from "../ProjectComponentTypes";
import { ProjectScriptTypeBodies } from "../Source/EditorProjectScriptTypes";
import { CSSceneEditorSession } from "../../../Modules/SceneEdit/Source/Session";
import { ReadMapSceneSource, PatchMapSceneSource } from "../../../Modules/SceneEdit/Source/MapSceneSource";

const Engine = resolve(import.meta.dirname, "../../../../CSEngine/Core/Source/Engine/Components");

it("uses actual registered engine components and module ownership for an empty and mixed project", () => {
	const root = mkdtempSync(join(tmpdir(), "cse-component-catalog-"));
	try {
		const scene = ReadMapSceneSource(JSON.stringify({
			version: 1, id: "catalog", name: "Catalog", description: "",
			entities: [{ localEntityId: "obj", name: "Object", components: [] }],
		}));
		if ("Error" in scene) throw new Error(scene.Error);
		const session = new CSSceneEditorSession(scene, "", "");
		const names = () => session.Catalog.map(entry => entry.Name);
		session.SetTypes(ReadTypeBodies(root, Engine, ["Engine"]));
		expect(names()).toEqual(expect.arrayContaining(["CMeshRenderer", "CMaterial", "CLight", "CHudText", "CSpinner"]));
		const presentation = (name: string) => session.Catalog.find(entry => entry.Name === name);
		expect(session.Catalog.every(entry => typeof entry.Icon === "string" && entry.Icon.length > 0 && typeof entry.Subsystem === "string")).toBe(true);
		expect(presentation("CMeshRenderer")).toMatchObject({ Icon: "view_in_ar", Subsystem: "render" });
		expect(presentation("CMaterial")).toMatchObject({ Icon: "palette", Subsystem: "render" });
		expect(presentation("CLight")).toMatchObject({ Icon: "lightbulb", Subsystem: "lighting" });
		expect(presentation("CHudText")).toMatchObject({ Icon: "text_fields", Subsystem: "ui" });
		expect(presentation("CSpinner")).toMatchObject({ Icon: "autorenew", Subsystem: "animation" });
		expect(names()).not.toContain("CMoverComponent");
		expect(names()).not.toContain("CStaticBody");
		expect(names()).not.toContain("CSimpleTriggerArea");
		expect(names()).not.toContain("CSharpComponent");
		expect(session.Add("CMeshRenderer")).toBe("CMeshRenderer added");
		expect(session.Rows()).toContainEqual(expect.objectContaining({ Declared: "Mesh Renderer.Preset" }));
		expect(session.Undo()).toContain("undone");
		expect(session.Redo()).toContain("redone");
		const original = JSON.stringify({
			version: 1, id: "catalog", name: "Catalog", description: "",
			entities: [{ localEntityId: "obj", name: "Object", components: [] }],
		});
		const saved = PatchMapSceneSource(original, session.Scene.Entities);
		if ("Error" in saved) throw new Error(saved.Error);
		expect(JSON.parse(saved.Text).entities[0].components[0].type).toBe("Mesh Renderer");
		mkdirSync(join(root, "Source"));
		writeFileSync(join(root, "Source", "Custom.ts"), "export class CCustom extends CComponent {}");
		writeFileSync(join(root, "Source", "Managed.cs"), "public class Managed : CScriptComponent {}");
		session.SetTypes(ReadTypeBodies(root, Engine, ["Engine", "Physics", "CSharpScripting", "Sdf"]));
		expect(names()).toEqual(expect.arrayContaining(["CMeshRenderer", "CStaticBody", "CMoverComponent", "CJumpOnSpace", "CSdfBody", "CCustom", "Managed"]));
		const hasPresentation = session.Catalog.every(entry => typeof entry.Icon === "string"
			&& entry.Icon.length > 0 && typeof entry.Subsystem === "string");
		expect(hasPresentation).toBe(true);
		expect(presentation("CStaticBody")).toMatchObject({ Icon: "crop_square", Subsystem: "physics" });
		expect(presentation("CSdfBody")).toMatchObject({ Icon: "terrain", Subsystem: "render" });
		expect(presentation("CCustom")).toMatchObject({ Icon: "extension", Subsystem: "custom" });
		expect(presentation("Managed")).toMatchObject({ Icon: "extension", Subsystem: "custom" });
		expect(names()).not.toContain("CSharpComponent");
		expect(names()).not.toContain("CSimpleTriggerArea");
		session.SetTypes(ReadTypeBodies(root, Engine, ["Engine"]));
		expect(names()).toContain("CCustom");
		expect(names()).not.toContain("Managed");
		expect(names()).not.toContain("CJumpOnSpace");
	} finally { rmSync(root, { recursive: true, force: true }); }
});


it("refuses ambiguous component identifiers and authored map keys without modifying the entity", () => {
	const scene = ReadMapSceneSource(JSON.stringify({
		version: 1, id: "conflicts", name: "Conflicts", description: "",
		entities: [{ localEntityId: "obj", name: "Object", components: [] }],
	}));
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene, "", "");
	session.SetTypes([
		{ Name: "CSame", Language: "ts", Text: "class CSame extends CComponent {}" },
		{ Name: "CSame", Language: "csharp", Text: "class CSame : CScriptComponent {}" },
		{ Name: "CFirst", Language: "ts", Text: "class CFirst extends CComponent {}", DisplayName: "Shared" },
		{ Name: "CSecond", Language: "ts", Text: "class CSecond extends CComponent {}", DisplayName: "Shared" },
		{ Name: "CUnique", Language: "ts", Text: "class CUnique extends CComponent {}" },
	]);
	expect(session.Catalog.map(entry => entry.Name)).toEqual(["CUnique"]);
	for (const name of ["CSame", "CFirst", "CSecond"]) {
		expect(session.Add(name)).toContain("ambiguous");
	}
	expect(session.Scene.Entities[0]?.Components).toEqual([]);
	expect(session.CanUndo()).toBe(false);
	expect(session.Add("CUnique")).toBe("CUnique added");
});


it("propagates disabled engine module requirements through project inheritance without hiding ordinary components", () => {
	const root = mkdtempSync(join(tmpdir(), "cse-module-inheritance-"));
	try {
		mkdirSync(join(root, "Source"));
		writeFileSync(join(root, "Source", "Custom.ts"), [
			"export class CPhysical extends RigidBody {}",
			"export class CIndirect extends CPhysical {}",
			"export class CCharacter extends CCharacterBody {}",
			"export class CPlain extends CComponent {}",
			"public partial class CPartial : CScriptComponent {}",
			"public class CConditional : CScriptComponent {",
			"#if MANAGED_VARIANT",
			" public CConditional() {}",
			"#endif",
			"}",
		].join("\n"));
		const scene = ReadMapSceneSource(JSON.stringify({
			version: 1, id: "dependencies", name: "Dependencies", description: "",
			entities: [{ localEntityId: "obj", name: "Object", components: [] }],
		}));
		if ("Error" in scene) throw new Error(scene.Error);
		const session = new CSSceneEditorSession(scene, "", "");
		const names = () => session.Catalog.map(entry => entry.Name);
		session.SetTypes(ReadTypeBodies(root, Engine, ["Engine"]));
		expect(names()).toContain("CPlain");
		for (const name of ["CRigidBody", "CPhysical", "CIndirect", "CCharacter"]) {
			expect(names()).not.toContain(name);
			expect(session.Add(name)).toContain("Physics");
		}
		expect(session.Scene.Entities[0]?.Components).toEqual([]);
		expect(session.CanUndo()).toBe(false);
		session.SetTypes(ReadTypeBodies(root, Engine, ["Engine", "Physics"]));
		expect(names()).toEqual(expect.arrayContaining(["CRigidBody", "CPhysical", "CIndirect", "CCharacter", "CPlain"]));
		expect(names()).not.toContain("CCharacterBody");
		expect(session.Add("CIndirect")).toBe("CIndirect added");
	} finally { rmSync(root, { recursive: true, force: true }); }
});


it("clears stale authoring choices when the host replaces the catalog with an empty library", () => {
	const session = new CSSceneEditorSession('Ent("Object", [])', "", "");
	session.SetTypes([{ Name: "CStale", Language: "ts", Text: "class CStale extends CComponent {}" }]);
	expect(session.Catalog.map(entry => entry.Name)).toEqual(["CStale"]);
	session.SetTypes([]);
	expect(session.Catalog).toEqual([]);
	expect(session.Add("CStale")).toContain("was not added");
	expect(session.CanUndo()).toBe(false);
});


it("leaves project TypeScript discovery to the authoritative dev-server catalog while retaining managed and engine types", () => {
	const root = mkdtempSync(join(tmpdir(), "cse-component-catalog-no-project-ts-"));
	try {
		mkdirSync(join(root, "Source"));
		writeFileSync(join(root, "Source", "Broken.ts"), "export class CBroken extends CComponent {");
		writeFileSync(join(root, "Source", "Managed.cs"), "public class CManaged : CScriptComponent {}");
		const entries = ReadTypeBodies(root, Engine, ["Engine", "CSharpScripting"], false);
		expect(entries.map(entry => entry.Name)).toContain("CManaged");
		expect(entries.map(entry => entry.Name)).not.toContain("CBroken");
		expect(entries.map(entry => entry.Name)).toContain("CMeshRenderer");
	} finally { rmSync(root, { recursive: true, force: true }); }
});

it("returns an empty typed library and diagnostic on discovery failure", () => {
	const failure = "Unsupported map component registration in EngineModule.ts";
	expect(ReadComponentLibrary("", Engine, ["Engine"], () => { throw new Error(failure); }))
		.toEqual({ Types: [], ComponentCatalogError: failure });
	expect(ReadComponentLibrary("", Engine, ["Engine"], () => { throw "unreadable"; }))
		.toEqual({ Types: [], ComponentCatalogError: "unreadable" });
	expect(ReadComponentLibrary("", Engine, ["Engine"], () => [])).toEqual({ Types: [] });
});

it("allows only statically proven non-spatial project components on a group", () => {
	const root = mkdtempSync(join(tmpdir(), "cse-non-spatial-catalog-"));
	try {
		mkdirSync(join(root, "Source"));
		writeFileSync(join(root, "Source", "Custom.ts"), [
			"export class CBootstrap extends CComponent { static readonly bRequiresTransform = false; }",
			"export class CDefault extends CComponent {}",
			"export class CInstance extends CComponent { readonly bRequiresTransform = false; }",
			"export class CDynamic extends CComponent { static get bRequiresTransform() { return false; } }",
			"public partial class CPartial : CScriptComponent {}",
			"public class CConditional : CScriptComponent {",
			"#if MANAGED_VARIANT",
			" public CConditional() {}",
			"#endif",
			"}",
		].join("\n"));
		const scene = ReadMapSceneSource(JSON.stringify({
			version: 1, id: "nonspatial", name: "Nonspatial", description: "",
			entities: [{ localEntityId: "obj", name: "Group", hasTransform: false, components: [] }],
		}));
		if ("Error" in scene) throw new Error(scene.Error);
		const session = new CSSceneEditorSession(scene, "", "");
		session.SetTypes(ReadTypeBodies(root, Engine, ["Engine"]));
		expect(session.AvailableCatalog().map(kind => kind.Name)).toEqual(["CBootstrap"]);
		for (const name of ["CDefault", "CInstance", "CDynamic", "CMeshRenderer"]) {
			expect(session.Add(name)).toContain("requires Transform");
		}
		expect(session.CanUndo()).toBe(false);
		expect(session.Add("CBootstrap")).toBe("CBootstrap added");
		expect(session.Scene.Entities[0]?.bHasTransform).toBe(false);
		expect(session.Scene.Entities[0]?.Components).toEqual([{ Kind: "comp", Type: "Bootstrap", Props: {} }]);
		expect(session.Undo()).toContain("undone");
		expect(session.Redo()).toContain("redone");
	} finally { rmSync(root, { recursive: true, force: true }); }
});

it("inherits non-spatial requirements only from a resolved base and respects overrides", () => {
	const root = mkdtempSync(join(tmpdir(), "cse-non-spatial-inheritance-"));
	try {
		mkdirSync(join(root, "Source"));
		const source = join(root, "Source");
		writeFileSync(join(source, "Base.ts"), [
			"export abstract class CRoot extends CComponent { static readonly bRequiresTransform: boolean = false; }",
			"export { CRoot as BootstrapBase };",
			"export class CLocal extends CRoot {}",
			"export class COverride extends CRoot { static readonly bRequiresTransform = true; }",
			"export class CGetter extends CRoot { static get bRequiresTransform() { return false; } }",
			"export class CInstance extends CRoot { readonly bRequiresTransform = true; }",
			"public partial class CPartial : CScriptComponent {}",
			"public class CConditional : CScriptComponent {",
			"#if MANAGED_VARIANT",
			" public CConditional() {}",
			"#endif",
			"}",
		].join("\n"));
		writeFileSync(join(source, "Child.ts"), [
			'import { BootstrapBase } from "./Base";',
			"export class CChild extends BootstrapBase {}",
			"export class CGrandchild extends CChild {}",
			"public partial class CPartial : CScriptComponent {}",
			"public class CConditional : CScriptComponent {",
			"#if MANAGED_VARIANT",
			" public CConditional() {}",
			"#endif",
			"}",
		].join("\n"));
		writeFileSync(join(source, "Unresolved.ts"), "export class CUnresolved extends CRoot {}");
		const types = ReadTypeBodies(root, Engine, ["Engine"]);
		const metadata = (name: string) => types.find(type => type.Name === name)?.bRequiresTransform;
		expect(metadata("CLocal")).toBe(false);
		expect(metadata("CChild")).toBe(false);
		expect(metadata("CGrandchild")).toBe(false);
		expect(metadata("CInstance")).toBe(false);
		for (const name of ["COverride", "CGetter", "CUnresolved"]) expect(metadata(name)).toBeUndefined();
		const scene = ReadMapSceneSource(JSON.stringify({
			version: 1, id: "inherit", name: "Inherit", description: "",
			entities: [{ localEntityId: "obj", name: "Group", hasTransform: false, components: [] }],
		}));
		if ("Error" in scene) throw new Error(scene.Error);
		const session = new CSSceneEditorSession(scene, "", "");
		session.SetTypes(types);
		expect(session.AvailableCatalog().map(kind => kind.Name).sort()).toEqual(["CChild", "CGrandchild", "CInstance", "CLocal"]);
		expect(session.Add("COverride")).toContain("requires Transform");
		expect(session.Add("CChild")).toBe("CChild added");
	} finally { rmSync(root, { recursive: true, force: true }); }
});

it("excludes mutually incompatible registered physics bodies without hiding independent components", () => {
	const root = mkdtempSync(join(tmpdir(), "cse-body-ownership-"));
	try {
		const types = ReadTypeBodies(root, Engine, ["Engine", "Physics", "Sdf"]);
		const bodies = ["CStaticBody", "CKinematicBody", "CRigidBody", "CMoverComponent", "CTriggerZone"];
		for (const body of bodies) {
			const session = new CSSceneEditorSession({ Entities: [{ Name: "Body", bMapEntity: true, Components: [] }] }, "", "");
			session.SetTypes(types);
			expect(session.Add(body)).toBe(body + " added");
			const before = session.Write();
			for (const other of bodies) {
				expect(session.AvailableCatalog().map(kind => kind.Name)).not.toContain(other);
				expect(session.Add(other)).toContain("already has");
				expect(session.Write()).toBe(before);
			}
			expect(session.AvailableCatalog().map(kind => kind.Name)).toEqual(expect.arrayContaining(["CMeshRenderer", "CSdfBody", "CJumpOnSpace", "CPlatformMover"]));
			expect(session.Undo()).toContain("undone");
			expect(session.AvailableCatalog().map(kind => kind.Name)).toEqual(expect.arrayContaining(bodies));
			expect(session.Redo()).toContain("redone");
		}
	} finally { rmSync(root, { recursive: true, force: true }); }
});

it("checks legacy physics body keys and history replay while preserving unrelated authored data", () => {
	const root = mkdtempSync(join(tmpdir(), "cse-body-history-"));
	try {
		const session = new CSSceneEditorSession({ Entities: [{ Name: "Body", bMapEntity: true, Components: [
			{ Kind: "comp", Type: "StaticBody", Props: { Count: 7 } },
			{ Kind: "csharp", Type: "RigidBody", Props: {} },
		] }] }, "", "");
		session.SetTypes(ReadTypeBodies(root, Engine, ["Engine", "Physics"]));
		const before = session.Write();
		expect(session.Add("CRigidBody")).toContain("already has");
		expect(session.Write()).toBe(before);
		expect(session.CanUndo()).toBe(false);
		expect(session.Remove("StaticBody")).toBe("StaticBody removed");
		expect(session.Add("CRigidBody")).toBe("CRigidBody added");
		expect(session.Undo()).toContain("undone");
		session.Scene.Entities[0]!.Components.push({ Kind: "comp", Type: "MoverComponent", Props: {} });
		const conflict = session.Write();
		expect(session.Redo()).toContain("already has");
		expect(session.Write()).toBe(conflict);
		expect(session.CanRedo()).toBe(true);
	} finally { rmSync(root, { recursive: true, force: true }); }
});

it("inherits render ownership from actual base declarations and protects history reattachment", () => {
	const root = mkdtempSync(join(tmpdir(), "cse-render-family-"));
	try {
		const source = join(root, "Source");
		mkdirSync(source);
		const mesh = relative(source, join(Engine, "MeshRenderer.ts")).replaceAll("\\", "/");
		const material = relative(source, join(Engine, "Material.ts")).replaceAll("\\", "/");
		writeFileSync(join(source, "Custom.ts"), [
			'import { MeshRenderer } from "' + mesh + '";',
			'import { CMaterial } from "' + material + '";',
			"export class CCustomMesh extends MeshRenderer {}",
			"export class COtherMesh extends CCustomMesh {}",
			"export class CCustomMaterial extends CMaterial {}",
			"export class CIndependent extends CComponent {}",
			"public partial class CPartial : CScriptComponent {}",
			"public class CConditional : CScriptComponent {",
			"#if MANAGED_VARIANT",
			" public CConditional() {}",
			"#endif",
			"}",
		].join("\n"));
		const types = ReadTypeBodies(root, Engine, ["Engine"]);
		const session = new CSSceneEditorSession({ Entities: [{ Name: "Box", bMapEntity: true, Components: [] }] }, "", "");
		session.SetTypes(types);
		expect(session.Add("CCustomMesh")).toBe("CCustomMesh added");
		const before = session.Write();
		for (const name of ["CMeshRenderer", "CCustomMesh", "COtherMesh"]) {
			expect(session.AvailableCatalog().map(kind => kind.Name)).not.toContain(name);
			expect(session.Add(name)).toContain("already has");
		}
		expect(session.Write()).toBe(before);
		expect(session.Add("CCustomMaterial")).toBe("CCustomMaterial added");
		expect(session.Add("CMaterial")).toContain("already has");
		expect(session.Add("CIndependent")).toBe("CIndependent added");
		expect(session.Add("CIndependent")).toBe("CIndependent added");
		const replay = new CSSceneEditorSession({ Entities: [{ Name: "Box", bMapEntity: true, Components: [] }] }, "", "");
		replay.SetTypes(types);
		expect(replay.Add("COtherMesh")).toBe("COtherMesh added");
		expect(replay.Undo()).toContain("undone");
		replay.Scene.Entities[0]!.Components.push({ Kind: "comp", Type: "MeshRenderer", Props: {} });
		const conflict = replay.Write();
		expect(replay.Redo()).toContain("already has");
		expect(replay.Write()).toBe(conflict);
		expect(replay.CanRedo()).toBe(true);
	} finally { rmSync(root, { recursive: true, force: true }); }
});

it("does not offer non-public managed classes and round-trips a public script", () => {
	const root = mkdtempSync(join(tmpdir(), "cse-managed-authoring-"));
	try {
		mkdirSync(join(root, "Source"));
		writeFileSync(join(root, "Source", "Managed.cs"), [
			"using CSEngine;",
			"namespace Game;",
			"internal class CHidden : CScriptComponent {}",
			"class CImplicitInternal : CScriptComponent {}",
			"public abstract class CBase : CScriptComponent {}",
			"public sealed class CPublic : CBase {",
			" [Expose]",
			" public int Power = 1;",
			"}",
			"public partial class CPartial : CScriptComponent {}",
			"public class CConditional : CScriptComponent {",
			"#if MANAGED_VARIANT",
			" public CConditional() {}",
			"#endif",
			"}",
		].join("\n"));
		const original = JSON.stringify({
			version: 1, id: "managed", name: "Managed", description: "",
			entities: [{ localEntityId: "obj", name: "Object", components: [] }],
		});
		const scene = ReadMapSceneSource(original);
		if ("Error" in scene) throw new Error(scene.Error);
		const session = new CSSceneEditorSession(scene);
		const entries = ReadTypeBodies(root, Engine, ["Engine", "CSharpScripting"]);
		session.SetTypes(entries);
		expect(session.Catalog.map(entry => entry.Name)).toContain("CPublic");
		for (const name of ["CHidden", "CImplicitInternal", "CBase"]) {
			expect(session.Catalog.map(entry => entry.Name)).not.toContain(name);
			expect(session.Add(name)).not.toBe(name + " added");
		}
		expect(session.CanUndo()).toBe(false);
		expect(session.Add("CPublic")).toBe("CPublic added");
		expect(session.Edit("CPublic.Power", "7")).toBe("Power set to 7");
		const patched = PatchMapSceneSource(original, session.Scene.Entities);
		if ("Error" in patched) throw new Error(patched.Error);
		expect(JSON.parse(patched.Text).entities[0].components).toEqual([
			{ type: "CSharpComponent", props: { Class: "CPublic", Fields: { Power: 7 } } },
		]);
		const reopened = ReadMapSceneSource(patched.Text);
		if ("Error" in reopened) throw new Error(reopened.Error);
		const again = new CSSceneEditorSession(reopened);
		again.SetTypes(entries);
		expect(again.Rows()).toContainEqual(expect.objectContaining({ Declared: "CPublic.Power", Text: "7" }));
		session.SetTypes(ReadTypeBodies(root, Engine, ["Engine"]));
		expect(session.Catalog.map(entry => entry.Name)).not.toContain("CPublic");
		expect(session.Rows()).toContainEqual(expect.objectContaining({ Declared: "CPublic.Power", Text: "7" }));
	} finally { rmSync(root, { recursive: true, force: true }); }
});

it("excludes managed scripts with only non-public or parameterized instance constructors", () => {
	const root = mkdtempSync(join(tmpdir(), "cse-managed-constructors-"));
	try {
		mkdirSync(join(root, "Source"));
		writeFileSync(join(root, "Source", "Managed.cs"), [
			"using CSEngine;",
			"namespace Game;",
			"public class CImplicit : CScriptComponent { static CImplicit() {} }",
			"public class CPrivate : CScriptComponent { private CPrivate() {} }",
			"public class CParameters : CScriptComponent { public CParameters(int x = 1) {} }",
			"public class COverloaded : CScriptComponent {",
			" public COverloaded(int x) {}",
			" public COverloaded() {}",
			"}",
			"public class CComment : CScriptComponent {",
			" /* private CComment() {} */",
			' public string Text = "private CComment() {}";',
			"}",
			"public class CMultiline : CScriptComponent {",
			" protected",
			" CMultiline() {}",
			"}",
			"public partial class CPartial : CScriptComponent {}",
			"public class CConditional : CScriptComponent {",
			"#if MANAGED_VARIANT",
			" public CConditional() {}",
			"#endif",
			"}",
		].join("\n"));
		const scene = ReadMapSceneSource(JSON.stringify({
			version: 1, id: "ctor", name: "Constructor", description: "",
			entities: [{ localEntityId: "obj", name: "Object", components: [] }],
		}));
		if ("Error" in scene) throw new Error(scene.Error);
		const session = new CSSceneEditorSession(scene);
		session.SetTypes(ReadTypeBodies(root, Engine, ["Engine", "CSharpScripting"]));
		const names = session.Catalog.map(entry => entry.Name);
		for (const name of ["CPrivate", "CParameters", "CMultiline", "CPartial", "CConditional"]) {
			expect(names).not.toContain(name);
			expect(session.Add(name)).not.toBe(name + " added");
		}
		expect(session.CanUndo()).toBe(false);
		expect(names).toEqual(expect.arrayContaining(["CImplicit", "COverloaded", "CComment"]));
	} finally { rmSync(root, { recursive: true, force: true }); }
});

it("resolves legacy serialized display keys after a project component adds a ShowAs label", () => {
	const scene = ReadMapSceneSource(JSON.stringify({
		version: 1, id: "legacy-display", name: "Legacy", description: "",
		entities: [{
			localEntityId: "obj", name: "Object",
			components: [{ type: "Foo", props: { Speed: 7 } }],
		}],
	}));
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	session.SetTypes(ProjectScriptTypeBodies([{
		Name: "CFoo", File: "C:/Game/Source/Foo.ts", Path: "Source/Foo.ts",
		Export: "CFoo", Module: "Game",
		Text: "export class CFoo extends CComponent {\n\t@Expose\n\tpublic Speed = 1;\n}",
		DisplayName: "Renamed Foo",
	}]));
	expect(session.Catalog).toContainEqual(expect.objectContaining({
		Name: "CFoo", DisplayName: "Renamed Foo",
	}));
	expect(session.Rows()).toContainEqual(expect.objectContaining({
		Declared: "Foo.Speed", Text: "7",
	}));
});


it("excludes project C# source scans from the desktop base library", () => {
	const root = mkdtempSync(join(tmpdir(), "cse-component-base-library-"));
	try {
		const source = join(root, "Source");
		mkdirSync(source);
		writeFileSync(join(source, "Project.ts"), "export class CProject extends CComponent {}");
		writeFileSync(join(source, "Managed.cs"), "public sealed class CManagedSource : CScriptComponent {}");

		const base = ReadTypeBodies(root, Engine, ["Engine", "CSharpScripting"], false, false);
		const names = base.map(entry => entry.Name);
		expect(names).not.toContain("CProject");
		expect(names).not.toContain("CManagedSource");

		const fallback = ReadTypeBodies(root, Engine, ["Engine", "CSharpScripting"]);
		expect(fallback.map(entry => entry.Name)).toEqual(
			expect.arrayContaining(["CProject", "CManagedSource"]),
		);
	} finally { rmSync(root, { recursive: true, force: true }); }
});

it("adds compiled managed declarations to the Inspector without source parsing or runtime imports", () => {
	const fullName = "Game.Scripts.BallWatcher";
	const managed = [{
		Name: "BallWatcher",
		FullName: fullName,
		DisplayName: "Ball Watcher",
		ScriptAliases: ["BallWatcher", "Watcher"],
		Members: [{
			Name: "HudKey", DeclaringType: fullName, Type: "System.String",
			Kind: "field" as const, Writable: true, Exposed: true, DisplayName: "HUD key",
		}, {
			Name: "InternalState", DeclaringType: fullName, Type: "System.Int32",
			Kind: "field" as const, Writable: true, Exposed: false, DisplayName: null,
		}, {
			Name: "ReadOnly", DeclaringType: fullName, Type: "System.Int32",
			Kind: "property" as const, Writable: false, Exposed: true, DisplayName: null,
		}],
		SourceLocations: [{ File: "Source/Scripts/BallWatcher.cs", Line: 19, Column: 2 }],
	}];
	const types = ProjectScriptTypeBodies([], managed, ["Engine", "CSharpScripting"]);
	const type = types.find(entry => entry.Language === "csharp");
	expect(type).toMatchObject({
		Name: fullName,
		Language: "csharp",
		Text: "",
		Category: "Project",
		MapKey: fullName,
		DisplayName: "Ball Watcher",
		ScriptAliases: ["BallWatcher", "Watcher"],
		Path: "Source/Scripts/BallWatcher.cs",
		Selectable: true,
		bCompilerComponent: true,
		Members: managed[0]!.Members,
	});

	const session = new CSSceneEditorSession({
		Entities: [{ Name: "Object", Components: [] }],
	});
	session.SetTypes(types);
	expect(session.Catalog).toContainEqual(expect.objectContaining({
		Name: fullName, Language: "csharp", DisplayName: "Ball Watcher",
	}));
	expect(session.Add(fullName)).toBe(fullName + " added");
	const aliasSession = new CSSceneEditorSession({
		Entities: [{ Name: "Object", Components: [] }],
	});
	aliasSession.SetTypes(types);
	expect(aliasSession.Add("Watcher")).toBe(fullName + " added");
	expect(session.Rows()).toContainEqual(expect.objectContaining({
		Declared: fullName + ".HudKey", Name: "HUD key", Editable: true,
	}));
	expect(session.Rows()).toContainEqual(expect.objectContaining({
		Declared: fullName + ".ReadOnly", Name: "ReadOnly", Editable: false,
	}));
	expect(session.Rows().some(row => row.Declared === fullName + ".InternalState")).toBe(false);
	expect(session.Edit(fullName + ".HudKey", "score")).toBe("HUD key set to score");
	const saved = session.Write();
	expect(saved).toContain("Game.Scripts.BallWatcher");
	expect(saved).toContain("HudKey");
});

it.each(["CExisting", "Existing", "Custom", "LegacyShared"])(
	"rejects compiler alias collisions with %s in the editor",
	(key) => {
		const session = new CSSceneEditorSession({
			Entities: [{ Name: "Object", bMapEntity: true, Components: [] }],
		}, "", "");
		session.SetTypes(ProjectScriptTypeBodies([
			{
				Name: "CExisting", File: "C:/Game/Source/Existing.ts",
				Export: "CExisting", Module: "Game",
				Text: "export class CExisting extends CComponent {}",
				DisplayName: "Custom", ScriptAliases: ["LegacyShared"],
			},
			{
				Name: "CPlugin", File: "C:/Plugins/Source/Plugin.ts",
				Export: "CPlugin", Module: "Plugin",
				Text: "export class CPlugin extends CComponent {}",
				ScriptAliases: [key],
			},
		]));
		expect(session.Catalog).toEqual([]);
		expect(session.Add("CExisting")).toContain("ambiguous");
		expect(session.Add("CPlugin")).toContain("ambiguous");
		expect(session.Scene.Entities[0]!.Components).toEqual([]);
		expect(session.CanUndo()).toBe(false);
	},
);

it("uses exact compiler aliases for non-spatial Transform removal and history", () => {
	const session = new CSSceneEditorSession({
		Entities: [{
			Name: "Group", bMapEntity: true, bHasTransform: true,
			Position: [2, 3, 4],
			Components: [{ Kind: "comp", Type: "CLegacy", Props: { Count: 7 } }],
		}],
	}, "", "");
	const types = ProjectScriptTypeBodies([{
		Name: "CBootstrap", File: "C:/Game/Source/Bootstrap.ts",
		Export: "CBootstrap", Module: "Game",
		Text: "export class CBootstrap extends CBase {}",
		ScriptAliases: ["CLegacy"], bRequiresTransform: false,
	}]);
	session.SetTypes(types);
	const entity = session.Scene.Entities[0]!;
	const before = structuredClone(entity);
	expect(session.SetTransformPresence(false)).toBe("Transform removed");
	expect(entity.Components).toEqual(before.Components);
	expect(session.Undo()).toBe("Group undone");
	expect(entity).toEqual(before);
	session.SetTypes([{ ...types[0]!, Selectable: false, UnavailableModule: "Plugin" }]);
	expect(session.Redo()).toContain("CLegacy requires Transform");
	expect(entity).toEqual(before);
	session.SetTypes(types);
	expect(session.Redo()).toBe("Group redone");
	expect(session.Undo()).toBe("Group undone");
	entity.Components[0]!.Type = "Legacy";
	expect(session.SetTransformPresence(false)).toContain("Legacy requires Transform");
});

it("refuses Transform removal for a compiler alias shared with a spatial component", () => {
	const session = new CSSceneEditorSession({
		Entities: [{
			Name: "Object", bMapEntity: true, bHasTransform: true,
			Components: [{ Kind: "comp", Type: "Shared", Props: {} }],
		}],
	}, "", "");
	session.SetTypes(ProjectScriptTypeBodies([
		{
			Name: "CBootstrap", File: "C:/Game/Source/Bootstrap.ts",
			Export: "CBootstrap", Module: "Game",
			Text: "export class CBootstrap extends CComponent {}",
			ScriptAliases: ["Shared"], bRequiresTransform: false,
		},
		{
			Name: "CSpatial", File: "C:/Plugins/Source/Spatial.ts",
			Export: "CSpatial", Module: "Plugin",
			Text: "export class CSpatial extends CComponent {}",
			ScriptAliases: ["Shared"],
		},
	]));
	const entity = session.Scene.Entities[0]!;
	const before = structuredClone(entity);
	expect(session.SetTransformPresence(false)).toContain("Shared requires Transform");
	expect(entity).toEqual(before);
	expect(session.CanUndo()).toBe(false);
});

it.each(["physics", "Mesh Renderer", "Material"] as const)(
	"preserves exact compiler alias ownership of %s through Add and Redo",
	(owner) => {
		const traits = owner === "physics" ? { bOwnsPhysicsBody: true as const }
			: { RenderOwnership: owner };
		const types = ProjectScriptTypeBodies([
			{
				Name: "CExisting", File: "C:/Game/Source/Existing.ts",
				Export: "CExisting", Module: "Game",
				Text: "export class CExisting extends CBase {}",
				ScriptAliases: ["CLegacy"], ...traits,
			},
			{
				Name: "CNext", File: "C:/Game/Source/Next.ts",
				Export: "CNext", Module: "Game",
				Text: "export class CNext extends CBase {}", ...traits,
			},
			{
				Name: "CIndependent", File: "C:/Game/Source/Independent.ts",
				Export: "CIndependent", Module: "Game",
				Text: "export class CIndependent extends CComponent {}",
			},
		]);
		const session = new CSSceneEditorSession({
			Entities: [{ Name: "Object", bMapEntity: true, Components: [] }],
		}, "", "");
		session.SetTypes(types);
		expect(session.Add("CNext")).toBe("CNext added");
		expect(session.Undo()).toContain("undone");
		const entity = session.Scene.Entities[0]!;
		entity.Components.push({ Kind: "comp", Type: "CLegacy", Props: { Value: 7 } });
		const before = session.Write();
		expect(session.AvailableCatalog().map(kind => kind.Name)).toEqual(["CIndependent"]);
		expect(session.Add("CNext")).toContain("already has");
		expect(session.Redo()).toContain("already has");
		expect(session.Write()).toBe(before);
		expect(session.CanRedo()).toBe(true);
		// An alias is an exact key, not another display name.
		entity.Components[0]!.Type = "Legacy";
		expect(session.AvailableCatalog().map(kind => kind.Name)).toContain("CNext");
		entity.Components[0]!.Type = "CLegacy";
		entity.Components[0]!.Kind = "csharp";
		expect(session.AvailableCatalog().map(kind => kind.Name)).toContain("CNext");
	},
);

it("does not expose arbitrary Inspector fields for an ambiguous compiler alias", () => {
	const types = ProjectScriptTypeBodies([
		{
			Name: "CFirst", File: "C:/Game/Source/First.ts",
			Export: "CFirst", Module: "Game", ScriptAliases: ["Shared"],
			Text: "class CFirst extends CComponent {\n @Expose\n public First = 1;\n}",
		},
		{
			Name: "CSecond", File: "C:/Game/Source/Second.ts",
			Export: "CSecond", Module: "Game", ScriptAliases: ["Shared"],
			Text: "class CSecond extends CComponent {\n @Expose\n public Second = 2;\n}",
		},
	]);
	const session = new CSSceneEditorSession({
		Entities: [{ Name: "Object", bMapEntity: true,
			Components: [{ Kind: "comp", Type: "Shared", Props: { First: 7, Second: 8 } }] }],
	}, "", "");
	for (const order of [types, [...types].reverse()]) {
		session.SetTypes(order);
		const before = session.Write();
		expect(session.Rows().filter(row => row.Declared.startsWith("Shared."))).toEqual([]);
		expect(session.Edit("Shared.First", "42")).toBe("That field is not on this entity.");
		expect(session.Edit("Shared.Second", "42")).toBe("That field is not on this entity.");
		expect(session.Write()).toBe(before);
		expect(session.CanUndo()).toBe(false);
	}
	session.SetTypes([types[0]!]);
	expect(session.Rows()).toContainEqual(expect.objectContaining({
		Declared: "Shared.First", Text: "7", Editable: true,
	}));
});

it("resolves exact compiler aliases in the Inspector by component language", () => {
	const fullName = "Game.Managed";
	const types = ProjectScriptTypeBodies([{
		Name: "CProject", File: "C:/Game/Source/Project.ts",
		Export: "CProject", Module: "Game", ScriptAliases: ["Shared"],
		Text: "class CProject extends CComponent {\n @Expose\n public ProjectValue = 1;\n}",
	}], [{
		Name: "Managed", FullName: fullName, DisplayName: "Managed",
		ScriptAliases: ["Shared"], SourceLocations: [],
		Members: [{ Name: "ManagedValue", DeclaringType: fullName, Type: "System.Int32",
			Kind: "field", Writable: true, Exposed: true, DisplayName: null }],
	}], ["Engine", "CSharpScripting"]);
	const session = new CSSceneEditorSession({
		Entities: [
			{ Name: "Script", Components: [{ Kind: "comp", Type: "Shared", Props: { ProjectValue: 7 } }] },
			{ Name: "Managed", Components: [{ Kind: "csharp", Type: "Shared", Props: { ManagedValue: 9 } }] },
			{ Name: "Unknown", Components: [{ Kind: "csharp", Type: "Other.Shared", Props: { ManagedValue: 42 } }] },
		],
	}, "", "");
	for (const order of [types, [...types].reverse()]) {
		session.SetTypes(order);
		session.Select("Script");
		expect(session.Rows()).toContainEqual(expect.objectContaining({
			Declared: "Shared.ProjectValue", Text: "7", Editable: true,
		}));
		expect(session.Rows().some(row => row.Declared === "Shared.ManagedValue")).toBe(false);
		session.Select("Managed");
		expect(session.Rows()).toContainEqual(expect.objectContaining({
			Declared: "Shared.ManagedValue", Text: "9", Editable: true,
		}));
		expect(session.Rows().some(row => row.Declared === "Shared.ProjectValue")).toBe(false);
		session.Select("Unknown");
		expect(session.Rows().some(row => row.Declared.startsWith("Other.Shared."))).toBe(false);
	}
});

it("refuses ambiguous component addresses shared by TS and C# on one entity", () => {
	const session = new CSSceneEditorSession({
		Entities: [{ Name: "Object", bMapEntity: true, Components: [
			{ Kind: "comp", Type: "Shared", Props: { Value: 7 } },
			{ Kind: "csharp", Type: "Shared", Props: { Value: 9 } },
		] }],
	}, "", "");
	session.SetTypes([
		{ Name: "CProject", Language: "ts", bCompilerComponent: true,
			ScriptAliases: ["Shared"],
			Text: "class CProject extends CComponent {\n @Expose\n public Value = 1;\n}" },
		{ Name: "Game.Managed", Language: "csharp", bCompilerComponent: true,
			ScriptAliases: ["Shared"], Text: "", Members: [
				{ Name: "Value", DeclaringType: "Game.Managed", Type: "System.Int32",
					Kind: "field", Writable: true, Exposed: true, DisplayName: null },
			] },
	]);
	const before = session.Write();
	expect(session.Rows().filter(row => row.Declared.startsWith("Shared."))).toEqual([]);
	expect(session.Rows().filter(row => row.Declared === "Shared")).toEqual([
		expect.objectContaining({ Editable: false, Removable: false, Kind: "component" }),
	]);
	expect(session.Edit("Shared.Value", "42")).toBe("That field is not on this entity.");
	expect(session.Remove("Shared")).toContain("ambiguous");
	expect(session.Write()).toBe(before);
	expect(session.CanUndo()).toBe(false);
});

it("refuses an ambiguous managed compiler alias instead of adding an arbitrary class", () => {
	const session = new CSSceneEditorSession({
		Entities: [{ Name: "Object", bMapEntity: true, Components: [] }],
	}, "", "");
	const types = ProjectScriptTypeBodies([], ["Game.First", "Game.Second"].map(FullName => ({
		Name: FullName.split(".")[1]!, FullName, DisplayName: null,
		ScriptAliases: ["Shared"], Members: [], SourceLocations: [],
	})), ["Engine", "CSharpScripting"]);
	for (const order of [types, [...types].reverse()]) {
		session.SetTypes(order);
		expect(session.Add("Shared")).toContain("ambiguous");
		expect(session.Scene.Entities[0]!.Components).toEqual([]);
		expect(session.CanUndo()).toBe(false);
	}
	session.SetTypes([types[0]!]);
	expect(session.Add("Shared")).toBe("Game.First added");
});

it("refuses ambiguous component field history until the address is unique again", () => {
	const session = new CSSceneEditorSession({
		Entities: [{ Name: "Object", Components: [{ Kind: "comp", Type: "Shared", Props: { Value: 7 } }] }],
	}, "", "");
	session.SetTypes([{
		Name: "CProject", Language: "ts", bCompilerComponent: true,
		ScriptAliases: ["Shared"],
		Text: "class CProject extends CComponent {\n @Expose\n public Value = 1;\n}",
	}]);
	expect(session.Edit("Shared.Value", "8")).toContain("set to 8");
	const entity = session.Scene.Entities[0]!;
	const managed = { Kind: "csharp" as const, Type: "Shared", Props: { Value: 9 } };
	entity.Components.unshift(managed);
	const before = session.Write();
	expect(session.Undo()).toContain("ambiguous");
	expect(session.Write()).toBe(before);
	expect(session.CanUndo()).toBe(true);
	entity.Components.shift();
	expect(session.Undo()).toContain("undone");
	entity.Components.unshift(managed);
	const undone = session.Write();
	expect(session.Redo()).toContain("ambiguous");
	expect(session.Write()).toBe(undone);
	expect(session.CanRedo()).toBe(true);
	entity.Components.shift();
	expect(session.Redo()).toContain("redone");
	expect(entity.Components[0]!.Props.Value).toBe(8);
});
