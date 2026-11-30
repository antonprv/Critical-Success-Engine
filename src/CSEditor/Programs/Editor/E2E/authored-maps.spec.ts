import { expect, test } from "@playwright/test";
import { mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";

test("opens authored maps through the content browser and saves the active map", async ({ page }) => {
	const root = process.env["CSE_EDITOR_PROJECT"];
	const evidence = process.env["CSE_EVIDENCE_DIR"];
	test.skip(!root || !evidence || process.env["CSE_MAP_E2E"] !== "1", "Use a disposable map project.");
	mkdirSync(root!, { recursive: true });
	if (readdirSync(root!).length) throw new Error("The map project directory must be empty.");
	mkdirSync(join(root!, "Content", "Maps"), { recursive: true });
	mkdirSync(join(root!, "Content", "Models"), { recursive: true });
	const collisionModel = "Content/Models/Ramp.gltf";
	writeFileSync(join(root!, collisionModel), JSON.stringify({ asset: { version: "2.0" } }));
	const largeModel = "Content/Models/Barrier.gltf";
	writeFileSync(join(root!, largeModel), JSON.stringify({ asset: { version: "2.0", generator: "Picker fixture" } }));
	utimesSync(join(root!, collisionModel), new Date("2026-01-01T12:00:00Z"), new Date("2026-01-01T12:00:00Z"));
	utimesSync(join(root!, largeModel), new Date("2026-06-01T12:00:00Z"), new Date("2026-06-01T12:00:00Z"));
	const first = "Content/Maps/2-Training.csemap";
	const second = "Content/Maps/1-Arena.csemap";
	for (const [path, id, entity] of [[first, "training", "TrainingMarker"], [second, "arena", "ArenaMarker"]]) {
		writeFileSync(join(root!, path!), JSON.stringify({
			version: 1, id, name: id, description: "", coordinateVersion: 2,
			entities: [{ localEntityId: "marker", name: entity, position: [0, 0, 0], components: [
				{ type: path === first ? "MeshRenderer" : "CMesh", props: { Preset: "Sphere" } },
				{ type: "CMaterial", props: { Color: [0.8, 0.4, 0.1] } },
				{ type: "Static Body", props: {} },
			] }],
		}), { flag: "wx" });
	}
	writeFileSync(join(root!, "Content", "Maps.json"), JSON.stringify({ FileVersion: 1, LoadFirst: "training" }));
	await page.setViewportSize({ width: 1280, height: 900 });
	await page.goto("/");
	await expect(page.locator("html")).toHaveAttribute("data-cse-ready", "1");
	await expect(page.getByRole("button", { name: "TrainingMarker", exact: true })).toBeVisible();

	const browser = page.locator(".editor-browser");
	await browser.locator('.editor-browser__items [data-browser-path="Content/Maps/"]').dblclick();
	const map = browser.locator(`.editor-browser__items [data-browser-path="${second}"]`);
	await map.click();
	await expect(page.getByRole("region", { name: "Map properties" })).toContainText(second);
	const inspector = page.getByRole("region", { name: "Map properties" });
	const preview = inspector.getByRole("img", { name: "Scene preview" });
	const update = inspector.getByRole("button", { name: "Update preview" });
	await expect(inspector).toContainText("Entities");
	await expect(inspector).toContainText("Components");
	await expect(preview).toHaveCount(0);
	await update.click();
	await expect(inspector.getByRole("status")).toContainText("Open this map");
	await expect(page.getByRole("button", { name: "ArenaMarker", exact: true })).toHaveCount(0);
	const placeholder = inspector.getByRole("button", { name: "Capture first preview" });
	const bounds = await placeholder.boundingBox();
	expect(bounds?.width).toBeGreaterThan(0);
	expect(bounds?.height).toBeCloseTo(bounds!.width, 0);
	await page.screenshot({ path: join(evidence!, "editor-map-first-preview.png") });
	await placeholder.click();
	const arena = page.getByRole("button", { name: "ArenaMarker", exact: true });
	await expect(arena).toBeVisible();
	await expect(preview).toBeVisible();
	await expect.poll(async () => {
		const dataUrl = await preview.getAttribute("src") ?? "";
		const { data } = PNG.sync.read(Buffer.from(dataUrl.split(",")[1] ?? "", "base64"));
		return data.some((red, index) => index % 4 === 0 && red > 95 && red > data[index + 1]! * 1.3 && red > data[index + 2]! * 1.6);
	}).toBe(true);
	const before = await preview.getAttribute("src");
	const saved = join(root!, "Saved", "MapPreviews");
	const [arenaImage] = readdirSync(saved);
	const bytes = (src: string) => Buffer.from(src.split(",")[1]!, "base64");
	expect(readdirSync(saved)).toEqual([arenaImage]);
	expect(readFileSync(join(saved, arenaImage!))).toEqual(bytes(before!));
	await page.locator(".editor-viewport__canvas").press("ArrowRight");
	await expect(preview).toHaveAttribute("src", before!);
	await update.click();
	await expect(preview).not.toHaveAttribute("src", before!);
	const replaced = (await preview.getAttribute("src"))!;
	expect(readdirSync(saved)).toEqual([arenaImage]);
	expect(readFileSync(join(saved, arenaImage!))).toEqual(bytes(replaced));
	await page.screenshot({ path: join(evidence!, "editor-map-camera-preview.png") });
	await arena.click();
	await expect(page.getByText("Mesh Renderer", { exact: true })).toBeVisible();
	await page.getByRole("combobox", { name: "Preset" }).selectOption("Box");
	await page.getByRole("button", { name: "Choose color…" }).click();
	const color = page.getByRole("region", { name: "Material color" });
	await expect(color.locator(".q-color-picker")).toBeVisible();
	await expect(page.getByRole("dialog", { name: "Choose color" })).toHaveCount(0);
	await expect(color).toHaveCSS("color-scheme", "dark");
	await page.screenshot({ path: join(evidence!, "editor-map-color-picker.png") });
	const theme = page.locator("[data-name='Menu']");
	await theme.getByRole("button", { name: "Theme", exact: true }).click();
	await theme.getByRole("menuitemcheckbox", { name: "Craft (light)", exact: true }).click();
	const openColor = page.getByRole("button", { name: "Choose color…" });
	if (await openColor.isVisible()) await openColor.click();
	await expect(color).toHaveCSS("color-scheme", "light");
	await page.screenshot({ path: join(evidence!, "editor-map-color-picker-light.png") });
	await page.getByRole("button", { name: "Close color picker" }).click();
	const mode = page.getByRole("combobox", { name: "Collision mode" });
	const shape = page.getByRole("combobox", { name: "Collision shape" });
	const renderer = page.getByRole("combobox", { name: "Collision renderer" });
	await expect(mode).toHaveValue("Simple");
	await shape.selectOption("Cylinder");
	await page.getByRole("button", { name: "Choose collision model…" }).click();
	const models = page.getByRole("dialog", { name: "Choose model" });
	const choices = models.getByRole("button", { name: /^Content\// });
	await expect(choices).toHaveText([largeModel, collisionModel]);
	await models.getByLabel("Sort by").selectOption("size");
	await expect(choices).toHaveText([collisionModel, largeModel]);
	await models.getByLabel("Sort by").selectOption("date");
	await expect(choices).toHaveText([largeModel, collisionModel]);
	await models.getByLabel("Model name").fill("ramp");
	await expect(choices).toHaveText([collisionModel]);
	await models.getByText("Advanced search").click();
	await models.getByLabel("Modified after").fill("2026-03-01");
	await expect(choices).toHaveCount(0);
	await models.getByLabel("Modified after").fill("");
	await models.getByLabel("Minimum size (bytes)").fill("40");
	await expect(choices).toHaveCount(0);
	await models.getByLabel("Minimum size (bytes)").fill("");
	await page.screenshot({ path: join(evidence!, "editor-map-model-picker.png") });
	await models.getByRole("button", { name: collisionModel }).click();
	await expect(shape).toHaveValue(collisionModel);
	await browser.getByRole("button", { name: "Parent folder" }).click();
	await browser.locator('.editor-browser__items [data-browser-path="Content/Models/"]').dblclick();
	const collisionDrop = page.getByRole("button", { name: "Choose collision model…" });
	await browser.locator(`.editor-browser__items [data-browser-path="${largeModel}"]`).dragTo(collisionDrop);
	await expect(shape).toHaveValue(largeModel);
	await browser.locator(`.editor-browser__items [data-browser-path="${collisionModel}"]`).dragTo(collisionDrop);
	await expect(shape).toHaveValue(collisionModel);
	await page.screenshot({ path: join(evidence!, "editor-collision-simple.png") });
	await mode.selectOption("Convex");
	await expect(shape).toHaveCount(0);
	await expect(renderer.locator("option:checked")).toHaveText("Last renderer (Box)");
	await renderer.selectOption("0");
	await page.screenshot({ path: join(evidence!, "editor-collision-convex.png") });
	await page.getByLabel("Position.x").fill("4");
	await page.getByRole("button", { name: "Apply", exact: true }).click();
	await page.keyboard.press("Control+s");
	await expect.poll(() => JSON.parse(readFileSync(join(root!, second), "utf8")).entities[0].position).toEqual([4, 0, 0]);
	expect(JSON.parse(readFileSync(join(root!, second), "utf8")).entities[0].components[0]).toMatchObject({
		type: "MeshRenderer", props: { Preset: "Box" },
	});
	expect(JSON.parse(readFileSync(join(root!, second), "utf8")).entities[0].components[2].props).toEqual({
		CollisionMode: "Convex", CollisionShape: collisionModel, CollisionRenderer: 0,
	});
	expect(JSON.parse(readFileSync(join(root!, first), "utf8")).entities[0].position).toEqual([0, 0, 0]);
	const pane = page.locator('[data-name="InspectorPane"]');
	await pane.getByLabel("Name", { exact: true }).click({ button: "right" });
	await expect(page.getByRole("menuitem", { name: /^(Add Entity|Добавить сущность)$/ })).toHaveCount(0);
	await expect(page.getByRole("menuitem", { name: /^(Add Component|Добавить компонент)…$/ })).toBeVisible();
	await page.keyboard.press("Escape");
	const addPreset = async (category: string, name: string) => {
		const surface = category === "Physics" ? "hierarchy" : "viewport";
		await page.locator(`[data-add-entity="${surface}"]`).click();
		await page.getByRole("menuitem", { name: category, exact: true }).click();
		if (name === "Kinematic Cylinder") await page.screenshot({ path: join(evidence!, "editor-add-physics-presets.png") });
		await page.getByRole("menuitem", { name, exact: true }).click();
	};
	await addPreset("Physics", "Static Box");
	await expect(page.getByRole("combobox", { name: "Collision shape" })).toHaveValue("Box");
	await addPreset("Physics", "Kinematic Cylinder");
	await expect(page.getByRole("combobox", { name: "Collision shape" })).toHaveValue("Cylinder");
	await addPreset("Character", "Capsule");
	await expect(page.getByRole("combobox", { name: "Preset" })).toHaveValue("Capsule");
	await addPreset("Camera", "StandardCamera");
	await expect(page.getByRole("button", { name: "Camera", exact: true })).toBeVisible();
	await page.keyboard.press("Control+s");
	await expect.poll(() => JSON.parse(readFileSync(join(root!, second), "utf8")).entities.slice(1)
		.map((entity: { name: string; components: { type: string }[] }) => [entity.name, entity.components.map(({ type }) => type)])).toEqual([
		["Static Box", ["Mesh Renderer", "Material", "Static Body"]],
		["Kinematic Cylinder", ["Mesh Renderer", "Material", "Kinematic Body"]],
		["Character", ["Mesh Renderer", "Material", "Mover Component"]],
		["Camera", ["Camera Component"]],
	]);
	await page.screenshot({ path: join(evidence!, "editor-authored-map.png") });
	await page.locator('[data-name="Menu"] .win-menubar__item').filter({ hasText: "Edit" }).click();
	await page.locator(".win-menu__item").filter({ hasText: "Project Preferences" }).click();
	const preferences = page.locator('[data-name="PreferencesRoot"]');
	await preferences.getByText("Maps", { exact: true }).click();
	const firstMap = preferences.locator('[data-name="LoadFirst"]').getByRole("combobox");
	await expect(firstMap).toContainText(first);
	await firstMap.press("Home");
	await firstMap.press("ArrowDown");
	await expect(firstMap).toContainText(second);
	await page.screenshot({ path: join(evidence!, "editor-load-first.png") });
	await preferences.locator('[data-name="SavePreferences"] button').click();
	await expect.poll(() => JSON.parse(readFileSync(join(root!, "Content", "Maps.json"), "utf8")).LoadFirst).toBe("arena");
	await page.reload();
	await expect(page.getByRole("button", { name: "ArenaMarker", exact: true })).toBeVisible();
	await browser.locator('.editor-browser__items [data-browser-path="Content/Maps/"]').dblclick();
	await map.click();
	await expect(preview).toHaveAttribute("src", replaced);
	await page.screenshot({ path: join(evidence!, "editor-map-reopened-preview.png") });
	const training = browser.locator(`.editor-browser__items [data-browser-path="${first}"]`);
	await training.click();
	await expect(placeholder).toBeVisible();
	await expect(preview).toHaveCount(0);
	await placeholder.click();
	await expect(inspector).toContainText(first);
	await expect(preview).toBeVisible();
	expect(readdirSync(saved)).toHaveLength(2);
	expect(readFileSync(join(saved, arenaImage!))).toEqual(bytes(replaced));
	await map.click();
	await expect(preview).toHaveAttribute("src", replaced);
});
