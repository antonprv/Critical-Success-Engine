// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const shots = join(tmpdir(), "cse-editor-shell");

test("the empty editor opens on Craft and can switch to Craft light", async ({ page }) => {
	mkdirSync(shots, { recursive: true });
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto("/");
	await expect(page.locator("html")).toHaveAttribute("data-cse-ready", "1");
	const frame = page.locator(".cse-program");
	await expect(frame).toHaveClass(/win-kit--craft/);
	await expect(frame).toHaveClass(/tw-dark/);
	await expect(page.getByText("Graph", { exact: true }).first()).toBeVisible();
	await expect(page.getByText("Scene", { exact: true }).first()).toBeVisible();
	await expect(page.getByText("Inspector", { exact: true }).first()).toBeVisible();
	await page.screenshot({ path: join(shots, "craft-dark.png") });

	await page.locator(".win-menubar__item", { hasText: "Theme" }).click();
	await page.locator(".win-menu__item", { hasText: "Craft (light)" }).click();
	await expect(frame).toHaveClass(/win-kit--craft/);
	await expect(frame).not.toHaveClass(/tw-dark/);
	await page.keyboard.press("Escape");
	await page.locator(".win-menubar__item", { hasText: "Theme" }).click();
	await expect(page.locator(".win-menu__item", { hasText: "Craft (light)" })).toHaveAttribute("aria-checked", "true");
	await expect(page.locator(".win-menu__item", { hasText: "Craft (dark)" })).toHaveAttribute("aria-checked", "false");
	await page.keyboard.press("Escape");
	await page.screenshot({ path: join(shots, "craft-light.png") });
});
