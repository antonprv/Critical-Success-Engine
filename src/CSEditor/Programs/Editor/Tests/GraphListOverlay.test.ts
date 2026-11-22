// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";
import GraphList from "../UIComponents/GraphList.vue";

const names = JSON.stringify(["Parent", "Child", "Gone"]);
const hierarchy = JSON.stringify([
	{ Name: "Parent" },
	{ Name: "Child", Parent: "Parent" },
	{ Name: "Gone", Parent: "Parent" },
]);

function labels(graph: ReturnType<typeof mount>): string[] {
	return graph.findAll(".editor-graph__item").map((item) => item.text());
}

it("hides a missing parent and shows the saved child at the root", () => {
	const graph = mount(GraphList, { props: { names, hierarchy, livePoses: JSON.stringify({
		hideMissing: true,
		poses: [{ Name: "Child", Position: [1, 2, 3], Rotation: [0, 0, 0, 1] }],
	}) } });
	expect(graph.props("hierarchy")).toBe(hierarchy);
	expect(graph.props("names")).toBe(names);
	expect(labels(graph)).toEqual(["Scene root", "Child"]);
	expect(graph.find("[data-depth='0']").text()).toBe("Child");
	graph.unmount();
});

it("keeps a child under a parent the snapshot still names", () => {
	const graph = mount(GraphList, { props: { hierarchy, livePoses: JSON.stringify({
		hideMissing: true,
		poses: [
			{ Name: "Parent", Position: [0, 0, 0], Rotation: [0, 0, 0, 1] },
			{ Name: "Child", Position: [1, 0, 0], Rotation: [0, 0, 0, 1] },
		],
	}) } });
	expect(graph.props("hierarchy")).toBe(hierarchy);
	expect(graph.find("[data-depth='0']").text()).toBe("Parent");
	expect(graph.find("[data-depth='1']").text()).toBe("Child");
	graph.unmount();
});

it("keeps the saved names when no overlay is set", () => {
	const graph = mount(GraphList, { props: { names: JSON.stringify(["Lamp", "Box"]) } });
	expect(labels(graph)).toEqual(["Scene root", "Lamp", "Box"]);
	graph.unmount();
});
