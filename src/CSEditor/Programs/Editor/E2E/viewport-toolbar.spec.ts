// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, test } from "@playwright/test";

test("a resized viewport exposes its tools and game controls", async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.goto("/");
	await expect(page.locator("html")).toHaveAttribute("data-cse-ready", "1");
	const sash = page.locator('[data-name="PreviewSplit"] > .win-split > .win-splitter');
	const sashBox = await sash.boundingBox();
	if (!sashBox) throw new Error("Preview splitter is not visible.");
	await page.mouse.move(sashBox.x + sashBox.width / 2, sashBox.y + sashBox.height / 2);
	await page.mouse.down();
	await page.mouse.move(sashBox.x + 450, sashBox.y + sashBox.height / 2, { steps: 8 });
	await page.mouse.up();
	await expect.poll(async () => (await page.locator('[data-name="WorkWindow"]').boundingBox())?.width ?? Infinity).toBeLessThan(300);
	const toolbar = page.locator('[data-name="ToolBar"] > .win-bar');
	const canvas = page.locator("canvas[data-editor-viewport]");
	const barBox = await toolbar.boundingBox();
	const canvasBox = await canvas.boundingBox();
	const background = page.locator('[data-name="BtnBackground"] button');
	const buttonBox = await background.boundingBox();
	if (!barBox || !canvasBox || !buttonBox) throw new Error("The viewport toolbar is not visible.");
	expect(barBox.y + barBox.height).toBeLessThanOrEqual(canvasBox.y + 1);
	expect(buttonBox.y + buttonBox.height).toBeLessThanOrEqual(barBox.y + barBox.height + 1);
	await expect(background).toHaveClass(/win-button--default/);
	await background.click();
	await expect(background).not.toHaveClass(/win-button--default/);
	await page.locator('[data-name="BtnSelect"] button').focus();
	for (let index = 0; index < 10; index++) await page.keyboard.press("Tab");
	await expect(background).toBeFocused();
	await page.keyboard.press("Space");
	await expect(background).toHaveClass(/win-button--default/);
	await page.locator('[data-name="BtnGame"] button').click();
	await expect(canvas).toBeHidden();
	const play = page.locator('[data-name="BtnPlay"] button');
	await expect(play).toBeVisible();
	await expect(play).toBeDisabled();
	const playBox = await play.boundingBox();
	if (!playBox) throw new Error("The game controls are not visible.");
	const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("button")?.textContent,
		{ x: playBox.x + playBox.width / 2, y: playBox.y + playBox.height / 2 });
	expect(hit).toContain("Play");
	await page.locator('[data-name="BtnScene"] button').click();
	await expect(canvas).toBeVisible();
});

test("compact window keeps scene and game controls reachable", async ({ page }) => {
	await page.setViewportSize({ width: 640, height: 480 });
	await page.goto("/");
	await expect(page.locator("html")).toHaveAttribute("data-cse-ready", "1");
	const select = page.locator('[data-name="BtnSelect"] button');
	await select.click();
	await expect(select).toHaveClass(/win-button--default/);
	await page.locator('[data-name="BtnGame"] button').click();
	const play = page.locator('[data-name="BtnPlay"] button');
	await expect(play).toBeVisible();
	await expect(play).toBeDisabled();
	const box = await play.boundingBox();
	if (!box) throw new Error("The game controls are not visible.");
	const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("button")?.textContent,
		{ x: box.x + box.width / 2, y: box.y + box.height / 2 });
	expect(hit).toContain("Play");
	await page.locator('[data-name="BtnScene"] button').click();
	await expect(select).toBeVisible();
});

test("scene map and viewport are hidden while the game tab is active", async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.goto("/");
	await expect(page.locator("html")).toHaveAttribute("data-cse-ready", "1");
	await page.locator(".win-menubar__item", { hasText: "View" }).click();
	await page.locator(".win-menu__item", { hasText: "Scene map" }).click();
	await expect(page.locator(".editor-map")).toBeVisible();
	await page.keyboard.press("Escape");
	await page.locator('[data-name="BtnGame"] button').click();
	await expect(page.locator(".editor-map")).toHaveCount(0);
	await expect(page.locator("canvas[data-editor-viewport]")).toBeHidden();
	await expect(page.locator('[data-name="ViewportHost"]')).toBeHidden();
	await expect(page.locator('[data-name="PageGame"] .win-layout__label')).toHaveText("Game preview is not available yet.");
	await page.locator('[data-name="BtnScene"] button').click();
	await expect(page.locator(".editor-map")).toBeVisible();
});

test("scene map text remains legible across editor themes", async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.goto("/");
	await expect(page.locator("html")).toHaveAttribute("data-cse-ready", "1");
	await page.locator(".win-menubar__item", { hasText: "View" }).click();
	await page.locator(".win-menu__item", { hasText: "Scene map" }).click();
	const map = page.locator(".editor-map");
	await expect(map.locator("text").first()).toBeVisible();
	for (const theme of ["Bootstrap (dark)", "Bootstrap (light)", "Windows XP (Blue)", "Craft (light)", "Babylon (dark)"]) {
		await page.locator(".win-menubar__item", { hasText: "Theme" }).click();
		await page.locator(".win-menu__item", { hasText: theme }).click();
		await expect(page.locator("[data-name=Status]")).toContainText(theme);
		await page.keyboard.press("Escape");
		await expect.poll(async () => map.evaluate(element => {
			const pixel = (color: string) => {
				const canvas = document.createElement("canvas");
				canvas.width = canvas.height = 1;
				const context = canvas.getContext("2d")!;
				context.fillStyle = color;
				context.fillRect(0, 0, 1, 1);
				return [...context.getImageData(0, 0, 1, 1).data];
			};
			const foreground = pixel(getComputedStyle(element.querySelector("text")!).fill);
			const background = pixel(getComputedStyle(element.parentElement!).backgroundColor);
			const luminance = (color: number[]) => color.slice(0, 3).map(value => {
				const channel = value / 255;
				return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
			}).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index]!, 0);
			const a = luminance(foreground), b = luminance(background);
			return background[3] === 255 ? (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) : 0;
		}), { message: `Scene map contrast in ${theme}` }).toBeGreaterThanOrEqual(4.5);
	}
});
