// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, test } from "@playwright/test";

test("empty portal space passes clicks through while popup content stays interactive", async ({ page }) => {
	await page.goto("/quasar.html?kit=classic&theme=win7-aero&only=QBtn");
	await expect(page.locator('[data-component="QBtn"]')).toBeVisible();
	await expect(page.locator(".win-quasar--loading")).toHaveCount(0);
	await page.evaluate(() => {
		const host = document.getElementById("cse-portals")!;
		Object.assign(host.style, { position: "fixed", inset: "0", height: "100%" });
		const below = document.createElement("button");
		below.textContent = "Window control";
		Object.assign(below.style, { position: "fixed", left: "0", top: "0", zIndex: "8000" });
		below.onclick = () => { below.textContent = "Window reached"; };
		document.body.append(below);
		const popup = document.createElement("button");
		popup.textContent = "Popup control";
		Object.assign(popup.style, { position: "fixed", left: "0", top: "40px" });
		popup.onclick = () => { popup.textContent = "Popup reached"; };
		host.append(popup);
	});
	await page.getByRole("button", { name: "Window control", exact: true }).click();
	await expect(page.getByRole("button", { name: "Window reached", exact: true })).toBeVisible();
	await page.getByRole("button", { name: "Popup control", exact: true }).click();
	await expect(page.getByRole("button", { name: "Popup reached", exact: true })).toBeVisible();
});
