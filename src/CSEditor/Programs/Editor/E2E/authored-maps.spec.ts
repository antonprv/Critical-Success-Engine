import { expect, test } from "@playwright/test";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

test("opens authored maps through the content browser and saves the active map", async ({ page }) => {
	const root = process.env["CSE_EDITOR_PROJECT"];
	const evidence = process.env["CSE_EVIDENCE_DIR"];
	test.skip(!root || !evidence || process.env["CSE_MAP_E2E"] !== "1", "Use a disposable map project.");
	mkdirSync(root!, { recursive: true });
	if (readdirSync(root!).length) throw new Error("The map project directory must be empty.");
	mkdirSync(join(root!, "Content", "Maps"), { recursive: true });
	const first = "Content/Maps/1-Training.csemap";
	const second = "Content/Maps/2-Arena.csemap";
	for (const [path, id, entity] of [[first, "training", "TrainingMarker"], [second, "arena", "ArenaMarker"]]) {
		writeFileSync(join(root!, path!), JSON.stringify({
			version: 1, id, name: id, description: "", coordinateVersion: 2,
			entities: [{ localEntityId: "marker", name: entity, position: [0, 0, 0], components: [] }],
		}), { flag: "wx" });
	}
	await page.setViewportSize({ width: 1280, height: 900 });
	await page.goto("/");
	await expect(page.locator("html")).toHaveAttribute("data-cse-ready", "1");
	await expect(page.getByRole("button", { name: "TrainingMarker", exact: true })).toBeVisible();

	const browser = page.locator(".editor-browser");
	await browser.locator('.editor-browser__items [data-browser-path="Content/Maps/"]').click();
	const map = browser.locator(`.editor-browser__items [data-browser-path="${second}"]`);
	await map.click();
	await expect(page.getByRole("button", { name: "ArenaMarker", exact: true })).toHaveCount(0);
	await map.dblclick();
	const arena = page.getByRole("button", { name: "ArenaMarker", exact: true });
	await arena.click();
	await page.getByLabel("Position.x").fill("4");
	await page.getByRole("button", { name: "Apply", exact: true }).click();
	await page.keyboard.press("Control+s");
	await expect.poll(() => JSON.parse(readFileSync(join(root!, second), "utf8")).entities[0].position).toEqual([4, 0, 0]);
	expect(JSON.parse(readFileSync(join(root!, first), "utf8")).entities[0].position).toEqual([0, 0, 0]);
	await page.screenshot({ path: join(evidence!, "editor-authored-map.png") });
});
