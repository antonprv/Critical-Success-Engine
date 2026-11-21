// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const shots = join(tmpdir(), "cse-editor-shell");

test("the editor opens on Babylon dark and can switch to Craft light", async ({ page }) => {
	mkdirSync(shots, { recursive: true });
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto("/");
	await expect(page.locator("html")).toHaveAttribute("data-cse-ready", "1");
	const frame = page.locator(".cse-program");
	await expect(frame).toHaveClass(/win-kit--babylon/);
	await expect(frame).toHaveClass(/tw-dark/);
	await expect(page.getByText("Graph", { exact: true }).first()).toBeVisible();
	await expect(page.getByRole("button", { name: "Editor", exact: true })).toBeVisible();
	await expect(page.locator("[data-name='BtnContent']").getByRole("button", { name: "Content", exact: true })).toBeVisible();
	await expect(page.locator("[data-name='BtnSource']").getByRole("button", { name: "Source", exact: true })).toBeVisible();
	await expect(page.getByRole("button", { name: "Console", exact: true })).toBeVisible();
	await expect(page.getByText("Scene", { exact: true }).first()).toBeVisible();
	await expect(page.getByText("Inspector", { exact: true }).first()).toBeVisible();
	await page.screenshot({ path: join(shots, "babylon-dark.png") });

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

	await page.getByRole("button", { name: "Code", exact: true }).click();
	await page.getByRole("navigation", { name: "Code files" }).getByRole("button", { name: /\.ts$/ }).first().click();
	await expect(page.locator(".monaco-editor")).toBeVisible({ timeout: 20_000 });
	await page.getByRole("button", { name: "UI Designer", exact: true }).click();
	await expect(page.locator(".monaco-editor")).toHaveCount(0);
	await expect(page.getByText("UI Designer", { exact: true }).first()).toBeVisible();

	for (const [label, file] of [
		["Windows XP (Blue)", "xp-blue"],
		["Tailwind (light)", "tailwind-light"],
		["Tailwind (dark)", "tailwind-dark"],
		["Bootstrap (light)", "bootstrap-light"],
		["Bootstrap (dark)", "bootstrap-dark"],
		["Babylon (light)", "babylon-light"],
		["Babylon (dark)", "babylon-dark"],
	] as const) {
		await page.locator(".win-menubar__item", { hasText: "Theme" }).click();
		await page.locator(".win-menu__item", { hasText: label }).click();
		await expect(page.locator("[data-name='Status']")).toContainText(label);
		await page.keyboard.press("Escape");
		await page.screenshot({ path: join(shots, `${file}.png`) });
	}
});
