// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";
import SceneMap from "../UIComponents/SceneMap.vue";

it("shows positive Blender Y above the origin and nudges along XY", async () => {
	const map = mount(SceneMap, { props: { shown: true, marks: JSON.stringify([
		{ Name: "Origin", X: 0, Z: 0 },
		{ Name: "Forward", X: 0, Z: -3 },
	]) } });
	const marks = map.findAll("g");
	expect(marks[0]!.attributes("transform")).toBe("translate(2 5)");
	expect(marks[1]!.attributes("transform")).toBe("translate(2 2)");
	await map.find("svg").trigger("keydown", { key: "ArrowUp" });
	await map.find("svg").trigger("keydown", { key: "ArrowLeft", shiftKey: true });
	expect(map.emitted("nudge")?.map((args) => JSON.parse(args[0] as string))).toEqual([
		{ Axis: "y", Delta: 1 }, { Axis: "x", Delta: -0.1 },
	]);
});
