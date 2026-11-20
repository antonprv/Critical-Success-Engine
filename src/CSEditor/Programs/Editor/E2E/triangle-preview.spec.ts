// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, test } from "@playwright/test";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PNG } from "pngjs";

test("saves, reopens and selects a rotated triangle mesh", async ({ page }) => {
	test.skip(process.env["CSE_TRIANGLE_E2E"] !== "1", "Use an empty disposable triangle project.");
	const root = process.env["CSE_EDITOR_PROJECT"];
	if (!root) throw new Error("CSE_EDITOR_PROJECT must name an empty disposable directory.");
	mkdirSync(root, { recursive: true });
	if (readdirSync(root).length) throw new Error("The triangle project directory must be empty.");
	mkdirSync(join(root, "Content"));
	mkdirSync(join(root, "Source", "Scenes"), { recursive: true });
	const path = join(root, "Source", "Scenes", "Axes.ts");
	writeFileSync(path, `import { Ent, Comp } from "@cse/core/Engine/Core/EntityManifest";
import { MeshRenderer } from "@cse/core/Engine/Components/MeshRenderer";
import { StaticBody } from "@cse/core/Engine/Components/Physics/PhysicsBodies";
export const scene = { id: "axes", name: "Axes", coordinateVersion: 2, entities: [
  Ent("Mirror", [Comp(MeshRenderer, { Mesh: { shape: 4, vertices: [0,0,0,-4,0,-2,0,6,-4] }, Color: [1,0,1] }),
    Comp(StaticBody, { Shape: { shape: 5, vertices: [0,0,0,2,0,1,0,2,2], scale: [-2,3,-2] } })], { position: [0,0,2] }),
] };`, { flag: "wx" });
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto("/");
	await expect(page.locator("html")).toHaveAttribute("data-cse-ready", "1");
	const entity = page.getByRole("button", { name: "Mirror", exact: true });
	await entity.click();
	await page.getByLabel("Position.x").fill("1");
	await page.getByLabel("Rotation.z").fill("90");
	await page.getByRole("button", { name: "Apply", exact: true }).click();
	await page.keyboard.press("Control+s");
	await expect.poll(() => readFileSync(path, "utf8")).toContain("position: [1, 0, 2]");
	await page.reload();
	await entity.click();
	await expect(page.getByLabel("Position.x")).toHaveValue("1");
	await expect(page.getByLabel("Rotation.z")).toHaveValue("90");
	const canvas = page.locator("canvas[data-editor-viewport]");
	const centroid = async () => {
		const png = PNG.sync.read(await canvas.screenshot());
		let x = 0, y = 0, count = 0;
		for (let row = 0; row < png.height; row++) for (let col = 0; col < png.width; col++) {
			const i = (row * png.width + col) * 4;
			if (png.data[i]! > 150 && png.data[i + 1]! < 90 && png.data[i + 2]! > 140) {
				x += col; y += row; count++;
			}
		}
		return { x: x / count, y: y / count, width: png.width, height: png.height, count };
	};
	await expect.poll(async () => (await centroid()).count, { timeout: 30_000 }).toBeGreaterThan(30);
	await page.locator('[data-name="BtnSelect"] button').click();
	const box = await canvas.boundingBox();
	if (!box) throw new Error("The viewport is not visible.");
	const target = await centroid();
	await page.mouse.click(box.x + box.width - 12, box.y + box.height - 12);
	await expect(entity).toHaveAttribute("aria-pressed", "false");
	await page.mouse.click(box.x + target.x * box.width / target.width, box.y + target.y * box.height / target.height);
	await expect(entity).toHaveAttribute("aria-pressed", "true");
	await expect(page.locator("[data-preview-selection]")).toBeVisible();
	await canvas.focus();
	await page.keyboard.press("f");
	await expect.poll(async () => (await centroid()).count, { timeout: 10_000 }).toBeGreaterThan(30);
	await expect(page.locator("[data-preview-selection]")).toBeVisible();
	await page.screenshot({ path: join(tmpdir(), "cse-triangle-frame-e2e.png") });
});
