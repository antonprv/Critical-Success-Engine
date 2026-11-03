// Export the shared SVG for platforms that require raster application icons.
// Run from Core: node Tools/GenerateIcons.mjs (Playwright Chromium is required).
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const assets = new URL("../Assets/", import.meta.url);
const browser = await chromium.launch();
try {
	const page = await browser.newPage();
	const svg = await readFile(new URL("EngineIcon.svg", assets), "utf8");
	const entries = [];
	for (const size of [512, 256, 128, 64, 48, 32, 16]) {
		await page.setViewportSize({ width: size, height: size });
		await page.setContent(`<style>html,body{margin:0;background:transparent}svg{width:100vw;height:100vh}</style>${svg}`);
		const png = await page.screenshot({ omitBackground: true });
		if (size === 512) await writeFile(new URL("EngineIcon.png", assets), png);
		else entries.push({ size, png });
	}
	const header = Buffer.alloc(6 + entries.length * 16);
	header.writeUInt16LE(1, 2);
	header.writeUInt16LE(entries.length, 4);
	let offset = header.length;
	entries.forEach(({ size, png }, index) => {
		const at = 6 + index * 16;
		header[at] = header[at + 1] = size === 256 ? 0 : size;
		header.writeUInt16LE(1, at + 4);
		header.writeUInt16LE(32, at + 6);
		header.writeUInt32LE(png.length, at + 8);
		header.writeUInt32LE(offset, at + 12);
		offset += png.length;
	});
	await writeFile(new URL("EngineIcon.ico", assets), Buffer.concat([header, ...entries.map(({ png }) => png)]));
	console.log(`Exported EngineIcon.png and EngineIcon.ico to ${fileURLToPath(assets)}`);
} finally {
	await browser.close();
}
