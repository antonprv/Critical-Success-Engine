// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.
import { expect, test, type Page } from "@playwright/test";
import { join } from "node:path";
import { tmpdir } from "node:os";

async function Pixels(page: Page, png: Buffer): Promise<number[]> {
	return page.evaluate((encoded) => new Promise<number[]>((resolve, reject) => {
		const image = new Image(); image.onload = () => {
			const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height;
			const context = canvas.getContext("2d")!; context.drawImage(image, 0, 0);
			resolve([...context.getImageData(0, 0, image.width, image.height).data]);
		}; image.onerror = reject; image.src = "data:image/png;base64," + encoded;
	}), png.toString("base64"));
}

for (const theme of ["Windows Vista (Aero)", "Windows 7 (Aero)"]) {
	test(`${theme} really blurs and updates application pixels behind the frame`, async ({ page }) => {
		await page.goto("/");
		const frame = page.locator('.win-window[aria-label="Themes"]');
		await frame.locator(".win-window__titlebar").click();
		await frame.getByRole("radio", { name: theme, exact: true }).click();
		await page.locator(".win-desktop").evaluate((element) => {
			(element as HTMLElement).style.background = "repeating-linear-gradient(90deg,#000 0 16px,#fff 16px 32px)";
		});
		const rect = (await frame.boundingBox())!;
		const clip = { x: rect.x + 96, y: rect.y + 10, width: 44, height: 8 };
		await frame.evaluate((element) => { (element as HTMLElement).style.backdropFilter = "none"; });
		const sharp = await Pixels(page, await page.screenshot({clip}));
		await frame.evaluate((element) => { (element as HTMLElement).style.backdropFilter = ""; });
		const blurred = await Pixels(page, await page.screenshot({clip}));
		const peak = (pixels: number[]) => Math.max(...Array.from({length:43}, (_,x) => Math.abs(pixels[x*4]! - pixels[(x+1)*4]!)));
		expect(peak(sharp)).toBeGreaterThan(20);
		expect(peak(blurred)).toBeLessThan(peak(sharp) * 0.5);
		await page.locator(".win-desktop").evaluate((element) => { (element as HTMLElement).style.backgroundPosition = "8px 0"; });
		const changed = await Pixels(page, await page.screenshot({clip}));
		expect(changed.reduce((sum,value,index)=>sum+Math.abs(value-blurred[index]!),0)/changed.length).toBeGreaterThan(2);
		await page.screenshot({path:join(tmpdir(),theme.includes("Vista") ? "cse-vista-live-blur.png" : "cse-win7-live-blur.png")});
	});
}
