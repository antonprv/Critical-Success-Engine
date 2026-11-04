// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.
import { expect, test, type Page } from "@playwright/test";
import { join } from "node:path";
import { tmpdir } from "node:os";

async function Theme(page: Page, label: string): Promise<void> {
	await page.locator(".win-designer .win-menubar__item", {hasText:"Theme"}).click();
	await page.locator(".win-menu__item", {hasText:label}).click();
}
const Modes = ["Design", "Preview", "Simulate"];
async function Indicator(page: Page) {
	return page.locator(".win-designer__toolbar").evaluate((element) => {
		const style = getComputedStyle(element,"::before");
		return { color:style.backgroundColor, x:new DOMMatrixReadOnly(style.transform).m41, width:parseFloat(style.width), duration:style.transitionDuration, content:style.content };
	});
}

test("mode selection slides and changes color in modern kits, remains neutral in every Windows theme, and honors reduced motion", async ({page}) => {
	await page.setViewportSize({width:1280,height:800}); await page.goto("/");
	const toolbar=page.getByRole("toolbar",{name:"Editor mode"});
	for(const kit of ["Tailwind","Bootstrap","Babylon","Craft"]){
		for(const look of ["light","dark"]){
			await Theme(page,`${kit} (${look})`); const colors=new Set<string>();
			for(const [index,mode] of Modes.entries()){
				await toolbar.getByRole("button",{name:mode,exact:true}).click();
				await expect(toolbar).toHaveAttribute("data-mode",mode.toLowerCase());
				await expect.poll(async()=>{const state=await Indicator(page);return Math.round(state.x-state.width*index);}).toBe(0);
				const state=await Indicator(page);colors.add(state.color);expect(state.duration).toContain("0.18s");
				await toolbar.screenshot({path:join(tmpdir(),`cse-mode-${kit}-${look}-${mode}.png`)});
			}
			expect(colors.size).toBe(3);
		}
	}
	for(const theme of ["Windows 98","Windows ME","Windows 2000","Windows Classic (XP, Vista, 7)","Windows XP (Blue)","Windows XP (Olive Green)","Windows XP (Silver)","Windows XP (Media Center Royale)","Windows Vista (Basic)","Windows Vista (Aero)","Windows 7 (Basic)","Windows 7 (Aero)"]){
		await Theme(page,theme);const colors=new Set<string>();
		for(const mode of Modes){
			const button=toolbar.getByRole("button",{name:mode,exact:true});await button.click();
			expect((await Indicator(page)).content).toBe("none");
			colors.add(await button.evaluate(element=>getComputedStyle(element).backgroundColor));
		}
		expect(colors.size).toBe(1);
	}
	await toolbar.screenshot({path:join(tmpdir(),"cse-mode-windows.png")});
	await page.emulateMedia({reducedMotion:"reduce"});await Theme(page,"Bootstrap (dark)");
	await toolbar.getByRole("button",{name:"Design",exact:true}).focus();await page.keyboard.press("Enter");
	expect(parseFloat((await Indicator(page)).duration)).toBeLessThanOrEqual(0.001);await expect(toolbar).toHaveAttribute("data-mode","design");
});
