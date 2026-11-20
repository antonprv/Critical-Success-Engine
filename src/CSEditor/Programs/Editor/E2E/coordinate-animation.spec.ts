// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, test } from "@playwright/test";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Run with CSE_ANIMATION_E2E=1 and CSE_EDITOR_PROJECT pointing to an empty disposable directory.
test("preserves mixed coordinate versions and independent animation preview times", async ({ page }) => {
	test.skip(process.env["CSE_ANIMATION_E2E"] !== "1", "Use an empty disposable animation project.");
	const root = process.env["CSE_EDITOR_PROJECT"];
	if (!root) throw new Error("CSE_EDITOR_PROJECT must name an empty disposable directory.");
	mkdirSync(root, { recursive: true });
	if (readdirSync(root).length !== 0) throw new Error("The animation project directory must be empty.");
	mkdirSync(join(root, "Content"));
	mkdirSync(join(root, "Source", "Scenes"), { recursive: true });
	copyFileSync(join(process.cwd(), "E2E", "Fixtures", "animated.gltf"), join(root, "Content", "animated.gltf"));
	const scenePath = join(root, "Source", "Scenes", "Axes.ts");
	writeFileSync(scenePath, `import { Ent, Comp } from "@cse/core/Engine/Core/EntityManifest";
import { MeshRenderer } from "@cse/core/Engine/Components/MeshRenderer";
import { StaticBody } from "@cse/core/Engine/Components/Physics/PhysicsBodies";
export const scene = { id: "axes", name: "Axes", coordinateVersion: 2, entities: [
  Ent("Native", [Comp(MeshRenderer, { Mesh: { shape: 5, rootUrl: "Content/", sceneFilename: "animated.gltf" } })], { coordinateVersion: 2, position: [0, 2, 0] }),
  Ent("Legacy", [Comp(MeshRenderer, { Mesh: { shape: 5, rootUrl: "Content/", sceneFilename: "animated.gltf" } }), Comp(StaticBody, { Shape: { shape: 5, vertices: [0, 0, 0, 2, 0, 1, 0, 2, 2], scale: [-2, 3, -2] } })], { coordinateVersion: 1, position: [2, 0, -2] }),
] };
`, { flag: "wx" });

	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto("/");
	await expect(page.locator("html")).toHaveAttribute("data-cse-ready", "1");
	const native = page.getByRole("button", { name: "Native", exact: true });
	const legacy = page.getByRole("button", { name: "Legacy", exact: true });
	const summary = page.getByText("Animation", { exact: true });
	const slider = page.getByLabel("Animation time");
	const openAnimation = async (): Promise<void> => {
		await expect(summary).toBeVisible({ timeout: 30_000 });
		const details = page.locator(".editor-viewport__animation");
		if (!(await details.evaluate((element) => element.hasAttribute("open")))) await summary.click();
	};
	const seek = async (value: string): Promise<void> => {
		await slider.evaluate((element: HTMLInputElement, next) => {
			element.value = next;
			element.dispatchEvent(new Event("input", { bubbles: true }));
		}, value);
	};
	await native.click();
	await openAnimation();
	await page.waitForTimeout(1000);
	const canvas = page.locator("canvas[data-editor-viewport]");
	const before = await canvas.screenshot();
	await seek("0.75");
	await page.waitForTimeout(300);
	expect((await canvas.screenshot()).equals(before)).toBe(false);
	await legacy.click();
	await expect(page.getByLabel("Position.y")).toHaveValue("2");
	await openAnimation();
	await expect(slider).toHaveValue("0");
	await seek("0.25");
	await native.click();
	await openAnimation();
	await expect(slider).toHaveValue("0.75");
	await legacy.click();
	await openAnimation();
	await expect(slider).toHaveValue("0.25");
	await page.getByLabel("Position.y").fill("3");
	await page.getByLabel("Rotation.z").fill("90");
	await page.getByRole("button", { name: "Apply", exact: true }).click();
	await canvas.focus();
	await page.keyboard.press("Control+z");
	await expect(page.getByLabel("Position.y")).toHaveValue("2");
	await expect(page.getByLabel("Rotation.z")).toHaveValue("0");
	await page.keyboard.press("Control+y");
	await expect(page.getByLabel("Position.y")).toHaveValue("3");
	await expect(page.getByLabel("Rotation.z")).toHaveValue("90");
	await page.keyboard.press("Control+s");
	await expect.poll(() => readFileSync(scenePath, "utf8")).toContain("position: [2, 0, -3]");
	const legacyLine = readFileSync(scenePath, "utf8").split("\n").find((line) => line.includes('Ent("Legacy"'));
	expect(legacyLine).toContain("scale: [-2, 3, -2]");
	const rotation = legacyLine?.match(/["']?rotation["']?:\s*\[([^\]]+)\]/)?.[1]?.split(",").map(Number);
	expect(rotation).toHaveLength(4);
	expect(rotation![0]).toBeCloseTo(0);
	expect(rotation![1]).toBeCloseTo(Math.SQRT1_2);
	expect(rotation![2]).toBeCloseTo(0);
	expect(rotation![3]).toBeCloseTo(Math.SQRT1_2);
	await page.reload();
	await expect(legacy).toBeVisible();
	await legacy.click();
	await expect(page.getByLabel("Position.y")).toHaveValue("3");
	await expect(page.getByLabel("Rotation.z")).toHaveValue("90");
	await expect.poll(() => readFileSync(scenePath, "utf8")).toContain("scale: [-2, 3, -2]");
	await expect(summary).toBeVisible({ timeout: 30_000 });
	await page.screenshot({ path: join(tmpdir(), "cse-coordinate-animation-e2e.png") });
});
