import { expect, test } from "@playwright/test";
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

test("picks the framed FirstPerson wall in the viewport", async ({ page }) => {
	const root = process.env["CSE_EDITOR_PROJECT"];
	const evidence = process.env["CSE_EVIDENCE_DIR"];
	test.skip(!root || !evidence || process.env["CSE_MAP_E2E"] !== "1", "Use a disposable map project.");
	mkdirSync(root!, { recursive: true });
	if (readdirSync(root!).length) throw new Error("The map project directory must be empty.");
	const maps = join(root!, "Content", "Maps");
	mkdirSync(maps, { recursive: true });
	copyFileSync(
		resolve(process.cwd(), "../../../Templates/FirstPerson/Content/Maps/CharacterTest.csemap"),
		join(maps, "CharacterTest.csemap"),
	);
	await page.setViewportSize({ width: 1280, height: 900 });
	await page.goto("/");
	await expect(page.locator("html")).toHaveAttribute("data-cse-ready", "1");
	const wall = page.getByRole("button", { name: "Wall South", exact: true });
	const otherWall = page.getByRole("button", { name: "Wall North", exact: true });
	const canvas = page.locator(".editor-viewport__canvas");
	await page.locator('[data-name="BtnSelect"] button').click();
	await wall.click();
	await expect(page.locator("[data-preview-selection]")).toBeVisible();
	await canvas.press("f");
	await otherWall.click();
	await expect(otherWall).toHaveAttribute("aria-pressed", "true");
	const bounds = await canvas.boundingBox();
	if (!bounds) throw new Error("The viewport is not visible.");
	await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
	await page.screenshot({ path: join(evidence!, "editor-first-person-wall-picked.png") });
	await expect(wall).toHaveAttribute("aria-pressed", "true");
});
