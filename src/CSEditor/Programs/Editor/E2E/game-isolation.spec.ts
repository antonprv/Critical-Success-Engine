// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";

test("an isolated editor can embed an isolated game on another port", async ({ page }) => {
	const server = createServer((_request, response) => {
		response.writeHead(200, {
			"Content-Type": "text/html",
			"Cross-Origin-Opener-Policy": "same-origin",
			"Cross-Origin-Embedder-Policy": "credentialless",
		});
		response.end("<!doctype html><title>Game</title>");
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", resolve);
	});
	try {
		const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
		await page.goto("/");
		await expect(page.locator("html")).toHaveAttribute("data-cse-ready", "1");
		expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(true);
		await page.evaluate((src) => {
			const frame = document.createElement("iframe");
			frame.allow = "cross-origin-isolated";
			frame.setAttribute("credentialless", "");
			frame.src = src;
			document.body.append(frame);
		}, url);
		await expect.poll(() => page.frames().some((frame) => frame.url() === url)).toBe(true);
		const game = page.frames().find((frame) => frame.url() === url)!;
		expect(await game.evaluate(() => window.crossOriginIsolated)).toBe(true);
	} finally {
		await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
	}
});
