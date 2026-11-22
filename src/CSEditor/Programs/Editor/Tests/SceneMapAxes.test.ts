// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mount } from "@vue/test-utils";
import { expect, it, vi } from "vitest";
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

it("draws a live pose on X and Z and hides a mark the snapshot omits", () => {
	const marks = JSON.stringify([
		{ Name: "Ground", X: 0, Z: 0 },
		{ Name: "Ball", X: 0, Z: 0 },
		{ Name: "Lamp", X: 4, Z: 0 },
	]);
	const map = mount(SceneMap, { props: { shown: true, marks, livePoses: JSON.stringify({
		hideMissing: true,
		poses: [
			{ Name: "Ground", Position: [0, -0.5, 0], Rotation: [0, 0, 0, 1] },
			{ Name: "Ball", Position: [0, 0.49945348501205444, -2], Rotation: [0, 0, 0, 1] },
		],
	}) } });
	expect(map.props("marks")).toBe(marks);
	expect(map.findAll("g").map((mark) => mark.text())).toEqual(["Ground", "Ball"]);
	expect(map.findAll("g").map((mark) => mark.attributes("transform"))).toEqual([
		"translate(2 4)",
		"translate(2 2)",
	]);
	map.unmount();
});

it("moves a mark using SVG coordinates and ignores cancelled gestures", () => {
	const map = mount(SceneMap, { props: { shown: true, marks: JSON.stringify([{ Name: "Box", X: 0, Z: 0 }]) } });
	const svg = map.find("svg").element;
	Object.assign(svg, { setPointerCapture: vi.fn(), getScreenCTM: () => ({ inverse: () => ({}) }) });
	vi.stubGlobal("DOMPoint", class { constructor(public x: number, public y: number) {} matrixTransform() { return this; } });
	const pointer = (type: string, x: number, y: number) => {
		const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y });
		Object.defineProperty(event, "pointerId", { value: 1 });
		return event;
	};
	try {
		map.find("g").element.dispatchEvent(pointer("pointerdown", 0, 0));
		svg.dispatchEvent(pointer("pointerup", 1, 1));
		expect(map.emitted("select")?.[0]).toEqual(["Box"]);
		map.find("g").element.dispatchEvent(pointer("pointerdown", 0, 0));
		svg.dispatchEvent(pointer("pointerup", 3, 4));
		expect(JSON.parse(map.emitted("move")![0]![0] as string)).toEqual({ Name: "Box", X: 1, Y: -2 });
		map.find("g").element.dispatchEvent(pointer("pointerdown", 0, 0));
		svg.dispatchEvent(pointer("pointercancel", 3, 4));
		svg.dispatchEvent(pointer("pointerup", 3, 4));
		expect(map.emitted("move")).toHaveLength(1);
	} finally { vi.unstubAllGlobals(); map.unmount(); }
});
