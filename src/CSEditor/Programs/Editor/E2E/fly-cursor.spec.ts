// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, test } from "@playwright/test";
import { join } from "node:path";

test("RMB flight locks the real viewport and releases on mouse-up, Escape and blur", async ({ page }) => {
	await page.goto("/");
	await expect(page.locator("html")).toHaveAttribute("data-cse-ready", "1");
	const canvas = page.locator(".editor-viewport__canvas");
	await expect(canvas).toBeVisible();
	await expect.poll(() => canvas.evaluate((node: HTMLCanvasElement) => node.width === Math.floor(node.clientWidth * devicePixelRatio))).toBe(true);
	const bounds = (await canvas.boundingBox())!;
	const x = bounds.x + bounds.width * 0.4, y = bounds.y + bounds.height * 0.4;
	const locked = () => page.evaluate(() => document.pointerLockElement?.classList.contains("editor-viewport__canvas") ?? false);
	await page.mouse.move(x, y); await page.mouse.down({ button: "right" });
	await expect.poll(locked).toBe(true);
	await page.mouse.move(x + 60, y + 40);
	await page.keyboard.down("w"); await page.keyboard.up("w");
	if (process.env["CSE_EVIDENCE_DIR"]) await page.screenshot({ path: join(process.env["CSE_EVIDENCE_DIR"]!, "fly-locked.png") });
	await page.mouse.up({ button: "right" }); await expect.poll(locked).toBe(false);
	await page.mouse.move(x, y); await page.mouse.down({ button: "right" }); await expect.poll(locked).toBe(true);
	await page.keyboard.press("Escape"); await expect.poll(locked).toBe(false);
	await page.mouse.up({ button: "right" });
	await page.mouse.move(x, y); await page.mouse.down({ button: "right" }); await expect.poll(locked).toBe(true);
	await page.evaluate(() => window.dispatchEvent(new Event("blur"))); await expect.poll(locked).toBe(false);
	await page.mouse.up({ button: "right" });
	await page.mouse.move(x, y); await page.mouse.down({ button: "right" }); await expect.poll(locked).toBe(true);
	await page.mouse.down({ button: "left" });
	await page.mouse.up({ button: "right" }); await expect.poll(locked).toBe(false);
	await page.mouse.up({ button: "left" });
});
