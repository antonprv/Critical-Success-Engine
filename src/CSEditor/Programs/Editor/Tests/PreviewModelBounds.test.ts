// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it, vi } from "vitest";
import { CSPreviewGizmo, PreviewGizmo } from "../../../Modules/SceneEdit/Source/PreviewGizmo";
import { CSPreviewEnvironment, PreviewEnvironment } from "../../../Modules/SceneEdit/Source/PreviewEnvironment";

it("uses canonical preview constructors", () => {
	expect(CSPreviewGizmo.name).toBe("CSPreviewGizmo");
	expect(PreviewGizmo).toBe(CSPreviewGizmo);
	expect(CSPreviewEnvironment.name).toBe("CSPreviewEnvironment");
	expect(PreviewEnvironment).toBe(CSPreviewEnvironment);
});

it("picks offset model bounds after entity rotation instead of the origin proxy", () => {
	const canvas = document.createElement("canvas");
	Object.defineProperties(canvas, { clientWidth: { value: 200 }, clientHeight: { value: 200 } });
	canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 200, right: 200, bottom: 200, x: 0, y: 0, toJSON() {} });
	const overlay = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	const select = vi.fn();
	const gizmo = new CSPreviewGizmo(canvas, { Overlay: overlay, Select: select, Commit() {} }, () => {});
	const half = Math.SQRT1_2;
	gizmo.Sync([{ Name: "Model", X: 0, Y: 0, Z: 0, Rotation: [0, 0, half, half], ModelBounds: { Center: [0, 2, 0], Size: [1, 1, 1] } }]);
	gizmo.Camera([0, 0, 10, 0, 0, 0, 1]);
	gizmo.Configure("Model", "select", false);
	expect(gizmo.Pick(new MouseEvent("click", { clientX: 65, clientY: 100 }))).toBe("Model");
	expect(gizmo.Pick(new MouseEvent("click", { clientX: 100, clientY: 100 }))).toBe("");
	expect(overlay.querySelector("[data-preview-selection]")).not.toBeNull();
});
