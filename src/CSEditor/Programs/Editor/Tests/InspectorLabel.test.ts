// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";
import InspectorPane from "../UIComponents/InspectorPane.vue";
import { CSSceneEditorSession } from "../../../Modules/SceneEdit/Source/Session";
import { ReadMapSceneSource } from "../../../Modules/SceneEdit/Source/MapSceneSource";

it("names the inspector add command in plain words", () => {
	const pane = mount(InspectorPane);
	const add = pane.get("button.editor-inspector__add-button");
	expect(add.text()).toBe("Add component…");
	pane.unmount();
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
