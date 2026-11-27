import { expect, test } from "@playwright/test";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";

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
			entities: [{ localEntityId: "marker", name: entity, position: [0, 0, 0], components: [
				{ type: "CMesh", props: { Preset: "Sphere" } },
				{ type: "CMaterial", props: { Color: [0.8, 0.4, 0.1] } },
			] }],
		}), { flag: "wx" });
	}
	await page.setViewportSize({ width: 1280, height: 900 });
	await page.goto("/");
	await expect(page.locator("html")).toHaveAttribute("data-cse-ready", "1");
	await expect(page.getByRole("button", { name: "TrainingMarker", exact: true })).toBeVisible();

	const browser = page.locator(".editor-browser");
	await browser.locator('.editor-browser__items [data-browser-path="Content/Maps/"]').dblclick();
	const map = browser.locator(`.editor-browser__items [data-browser-path="${second}"]`);
	await map.click();
	await expect(page.getByRole("region", { name: "Map properties" })).toContainText(second);
	const preview = page.getByRole("region", { name: "Map properties" }).locator("canvas");
	await expect(preview).toBeVisible();
	await expect.poll(async () => {
		const { data } = PNG.sync.read(await preview.screenshot());
		return data.some((red, index) => index % 4 === 0 && red > 95 && red > data[index + 1]! * 1.3 && red > data[index + 2]! * 1.6);
	}).toBe(true);
	await page.screenshot({ path: join(evidence!, "editor-map-inspector.png") });
	await map.click({ button: "right" });
	await page.getByRole("menuitem", { name: "Update preview" }).click();
	await expect(page.getByRole("region", { name: "Map properties" })).toContainText(second);
	await expect(page.getByRole("button", { name: "ArenaMarker", exact: true })).toHaveCount(0);
	await map.dblclick();
	const arena = page.getByRole("button", { name: "ArenaMarker", exact: true });
	await arena.click();
	await page.getByRole("combobox", { name: "Preset" }).selectOption("Box");
	await page.getByRole("button", { name: "Choose color…" }).click();
	const color = page.getByRole("dialog", { name: "Choose color" });
	await expect(color.locator(".q-color-picker")).toBeVisible();
	await page.screenshot({ path: join(evidence!, "editor-map-color-picker.png") });
	await color.getByRole("button", { name: "Close" }).click();
	await page.getByLabel("Position.x").fill("4");
	await page.getByRole("button", { name: "Apply", exact: true }).click();
	await page.keyboard.press("Control+s");
	await expect.poll(() => JSON.parse(readFileSync(join(root!, second), "utf8")).entities[0].position).toEqual([4, 0, 0]);
	expect(JSON.parse(readFileSync(join(root!, second), "utf8")).entities[0].components[0].props.Preset).toBe("Box");
	expect(JSON.parse(readFileSync(join(root!, first), "utf8")).entities[0].position).toEqual([0, 0, 0]);
	await page.screenshot({ path: join(evidence!, "editor-authored-map.png") });
});
