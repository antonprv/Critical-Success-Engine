// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mount } from "@vue/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import InspectorPane from "../UIComponents/InspectorPane.vue";
import { EntityActionLabel, ComponentActionLabel } from "../Source/SceneActionLabels";
import { CSSceneEditorSession } from "../../../Modules/SceneEdit/Source/Session";
import { ReadMapSceneSource } from "../../../Modules/SceneEdit/Source/MapSceneSource";
let root: HTMLElement;
beforeEach(() => {
	root = document.createElement("div");
	root.className = "win-root";
	document.body.append(root);
});
afterEach(() => root.remove());

it("selects the authored enum when catalog rows replace an empty Inspector", async () => {
	const pane = mount(InspectorPane, { attachTo: root });
	try {
		await pane.setProps({ rows: JSON.stringify([
			{ Name: "Mode", Declared: "Game.Probe.Mode", Kind: "choice", Text: "Running", Editable: true,
				Choices: [{ Value: "Idle", Label: "Idle" }, { Value: "Running", Label: "Running" }] },
		]) });
		expect(pane.get("select").element.value).toBe("Running");
	} finally { pane.unmount(); }
});

it("names the inspector add command in plain words", () => {
	const pane = mount(InspectorPane);
	const add = pane.get("button.editor-inspector__add-button");
	expect(add.text()).toBe("Add Component…");
	pane.unmount();
});

it("renders registry icons in component headers and Add Component choices", async () => {
	const pane = mount(InspectorPane, { props: {
		rows: JSON.stringify([{
			Name: "Mesh Renderer", Declared: "Mesh Renderer", Editable: false, Text: "comp", Removable: true,
			Icon: "view_in_ar", Subsystem: "render",
		}]),
		catalog: JSON.stringify([{
			Name: "CMeshRenderer", DisplayName: "Mesh Renderer", Category: "Engine",
			Icon: "view_in_ar", Subsystem: "render",
		}]),
	} });
	try {
		const headerIcon = pane.get(".editor-inspector__group .win-icon");
		expect(headerIcon.attributes("data-icon")).toBe("view_in_ar");
		expect(headerIcon.attributes("data-subsystem")).toBe("render");
		await pane.get(".editor-inspector__add-button").trigger("click");
		const choice = root.querySelector<HTMLButtonElement>(".editor-inspector__component-popup button");
		expect(choice?.querySelector(".win-icon")?.getAttribute("data-icon")).toBe("view_in_ar");
		expect(choice?.querySelector(".editor-inspector__component-label")?.textContent).toBe("Mesh Renderer");
		expect(choice?.textContent).toContain("Mesh Renderer");
	} finally { pane.unmount(); }
});

it("uses the neutral transform icon for the Transform group", () => {
	const pane = mount(InspectorPane, { props: {
		rows: JSON.stringify([{ Name: "Position.x", Declared: "Transform.Position/0", Editable: true, Text: "0" }]),
	} });
	try {
		const icon = pane.get(".editor-inspector__group .win-icon");
		expect(icon.attributes("data-icon")).toBe("open_with");
		expect(icon.attributes("data-subsystem")).toBe("transform");
	} finally { pane.unmount(); }
});

it("renders map Scale in the same XYZ vector layout as Position and Rotation", () => {
	const source = JSON.stringify({
		version: 1, id: "vectors", name: "Vectors", description: "", coordinateVersion: 2,
		entities: [{ localEntityId: "object", name: "Object", position: [0, 0, 0], components: [] }],
	});
	const scene = ReadMapSceneSource(source);
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	const pane = mount(InspectorPane, { props: { rows: JSON.stringify(session.Rows()) } });
	try {
		const vectors = pane.findAll(".editor-inspector__vector");
		expect(vectors.map((vector) => vector.get("span").text())).toEqual(["Position", "Rotation", "Scale"]);
		const scale = vectors[2]!;
		expect(scale.findAll("input").map((field) => [
			field.attributes("aria-label"), field.element.value,
		])).toEqual([["Scale.x", "1"], ["Scale.y", "1"], ["Scale.z", "1"]]);
	} finally { pane.unmount(); }
});

it("commits individual vector drafts on Enter and blur, and cancels with Escape", async () => {
	const source = JSON.stringify({
		version: 1, id: "keyboard", name: "Keyboard", description: "", coordinateVersion: 2,
		entities: [{ localEntityId: "object", name: "Object", position: [0, 0, 0], components: [] }],
	});
	const scene = ReadMapSceneSource(source);
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	const commits: Record<string, string>[] = [];
	const pane = mount(InspectorPane, { props: {
		rows: JSON.stringify(session.Rows()),
		onApplyTransform: (payload: string) => {
			const fields = JSON.parse(payload) as Record<string, string>;
			commits.push(fields);
			session.ApplyInspectorTransform(fields);
		},
	} });
	const field = (name: string) => pane.get<HTMLInputElement>('input[aria-label="' + name + '"]');
	const refresh = () => pane.setProps({ rows: JSON.stringify(session.Rows()) });
	try {
		await field("Position.x").setValue("-");
		expect(commits).toEqual([]);
		await field("Position.x").setValue("-2.5");
		await field("Position.x").trigger("keydown", { key: "Enter" });
		await refresh();
		expect(commits).toEqual([{ "Transform.Position/0": "-2.5" }]);
		expect(session.Rows().find(row => row.Declared === "Transform.Position/0")?.Text).toBe("-2.5");
		await field("Position.x").trigger("blur");
		expect(commits).toHaveLength(1);
		await field("Scale.y").setValue("2.25");
		await field("Scale.y").trigger("blur");
		await refresh();
		expect(commits[1]).toEqual({ "Transform.Scale/1": "2.25" });
		expect(field("Scale.x").element.value).toBe("1");
		expect(field("Scale.y").element.value).toBe("2.25");
		expect(field("Scale.z").element.value).toBe("1");
		await field("Scale.z").setValue("9");
		await field("Scale.z").trigger("keydown", { key: "Escape" });
		await field("Scale.z").trigger("blur");
		expect(field("Scale.z").element.value).toBe("1");
		expect(commits).toHaveLength(2);
		await field("Position.y").setValue("-");
		await field("Position.y").trigger("blur");
		await refresh();
		expect(field("Position.y").element.value).toBe("0");
		expect(session.Rows().find(row => row.Declared === "Transform.Position/1")?.Text).toBe("0");
	} finally { pane.unmount(); }
});


it("keeps entity creation out of Inspector while allowing component additions", async () => {
	const session = new CSSceneEditorSession('Ent("Object", [])');
	const pane = mount(InspectorPane, { props: {
		rows: JSON.stringify(session.Rows()),
		catalog: JSON.stringify([{ Name: "CMaterial", DisplayName: "Material", Category: "Engine" }]),
	} });
	try {
		await pane.get("[data-inspector-pane]").trigger("contextmenu");
		const menu = root.querySelector('[role="menu"]')!;
		expect([...menu.querySelectorAll('[role="menuitem"]')].map(item => item.textContent?.trim()))
			.toEqual(["Add Component…", "Reset transform"]);
		await pane.get(".editor-inspector__add-button").trigger("click");
		const choice = [...root.querySelectorAll<HTMLButtonElement>(".editor-inspector__component-popup button")]
			.find(button => button.getAttribute("aria-label") === "Material");
		expect(choice).toBeDefined();
		expect(choice?.querySelector(".win-icon")?.getAttribute("aria-hidden")).toBe("true");
		choice!.click();
		expect(pane.emitted("add")).toEqual([["CMaterial"]]);
		expect(pane.emitted("sceneCommand")).toBeUndefined();
	} finally { pane.unmount(); }
});

it("localizes the two distinct authoring action labels", () => {
	expect(EntityActionLabel("en-US")).toBe("Add Entity");
	expect(ComponentActionLabel("en-US")).toBe("Add Component");
	expect(EntityActionLabel("ru-RU")).toBe("Добавить сущность");
	expect(ComponentActionLabel("ru")).toBe("Добавить компонент");
});

it("emits adjacent list movement and disables the boundary direction", async () => {
	const pane = mount(InspectorPane, { attachTo: root, props: { rows: JSON.stringify([
		{ Name: "Items[0]", Declared: "CProbe.Items/0", Text: "true",
			Kind: "bool", Editable: true, Drop: true, ListMovement: { Up: false, Down: true } },
	]) } });
	try {
		expect(pane.get('button[aria-label="Move Items[0] up"]').attributes("disabled")).toBeDefined();
		const down = pane.get('button[aria-label="Move Items[0] down"]');
		expect(down.attributes("disabled")).toBeUndefined();
		await down.trigger("click");
		expect(pane.emitted("moveListDown")).toEqual([["CProbe.Items/0"]]);
		await pane.get("button.editor-inspector__remove").trigger("click");
		expect(pane.emitted("drop")).toEqual([["CProbe.Items/0"]]);
	} finally { pane.unmount(); }
});

it("emits dictionary entry add and remove with the dictionary address", async () => {
	const pane = mount(InspectorPane, { attachTo: root, props: { rows: JSON.stringify([
		{ Name: "Scores", Declared: "CProbe.Scores", Text: "1", Editable: false,
			DictionaryScalar: "number", DictionaryMutable: true },
		{ Name: "old", Declared: "CProbe.Scores/old", Text: "4", Editable: true,
			DictionaryScalar: "number", DictionaryEntry: true },
	]) } });
	try {
		await pane.get('input[aria-label="Key for Scores"]').setValue("new");
		await pane.get("form").trigger("submit");
		await pane.get('button[aria-label="Remove key old"]').trigger("click");
		expect(pane.emitted("addDictionaryEntry")).toEqual([[JSON.stringify({ Declared: "CProbe.Scores", Key: "new" })]]);
		expect(pane.emitted("removeDictionaryEntry")).toEqual([[JSON.stringify({ Declared: "CProbe.Scores", Key: "old" })]]);
	} finally { pane.unmount(); }
});
