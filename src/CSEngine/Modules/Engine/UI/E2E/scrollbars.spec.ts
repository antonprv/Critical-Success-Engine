// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.
import {expect,test} from "@playwright/test";
import {join} from "node:path";
import {tmpdir} from "node:os";
test.use({launchOptions:{ignoreDefaultArgs:["--hide-scrollbars"],args:["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist",...(typeof process.getuid === "function" && process.getuid() === 0 ? ["--no-sandbox"] : [])]}});

test("native and toolkit scrollbars keep Windows geometry, arrows, grips and scrolling across all system themes",async({page})=>{
	await page.setViewportSize({width:1280,height:800});await page.goto("/");
	await page.locator(".win-taskbar__button",{hasText:"More controls"}).click();
	const custom=page.locator('.win-window[aria-label="More controls"] .win-scrollbar__thumb');await expect(custom).toBeVisible();
	const themes=page.locator('.win-window[aria-label="Themes"]');await themes.locator(".win-window__titlebar").click();
	await page.locator(".win-root").evaluate(root=>{
		const probe=document.createElement("div");probe.className="scrollbar-probe";probe.tabIndex=0;
		probe.style.cssText="position:fixed;right:16px;bottom:64px;width:180px;height:144px;overflow:scroll;border:1px solid #000;z-index:1000;background:white;color:black";
		probe.innerHTML='<div style="width:500px;height:500px;background:repeating-linear-gradient(#fff 0 24px,#eee 24px 48px)">Scroll vertically and horizontally</div>';root.append(probe);
	});
	const probe=page.locator(".scrollbar-probe");const shapes=new Set<string>();
	const labels=["Windows 98","Windows ME","Windows 2000","Windows Classic (XP, Vista, 7)","Windows XP (Blue)","Windows XP (Olive Green)","Windows XP (Silver)","Windows XP (Media Center Royale)","Windows Vista (Basic)","Windows Vista (Aero)","Windows 7 (Basic)","Windows 7 (Aero)"];
	for(const [index,label]of labels.entries()){
		await themes.getByRole("radio",{name:label,exact:true}).click();
		const style=await probe.evaluate(element=>{const thumb=getComputedStyle(element,"::-webkit-scrollbar-thumb");return{radius:thumb.borderRadius,shadow:thumb.boxShadow,image:thumb.backgroundImage,color:thumb.backgroundColor,width:(element as HTMLElement).offsetWidth-element.clientWidth-2,standard:getComputedStyle(element).scrollbarColor};});
		expect(style.width).toBe(17);expect(style.standard).toBe("auto");expect(style.radius).toBe(index<4?"0px":index<8?"3px":"2px");expect(style.shadow).not.toBe("none");
		if(index>=4)expect(style.image).toContain("linear-gradient");
		expect(await custom.evaluate(element=>getComputedStyle(element).borderRadius)).toBe(style.radius);
		shapes.add(JSON.stringify([style.radius,style.image,style.color]));
		await probe.evaluate(element=>{element.scrollTop=0;element.scrollLeft=0;});
		const box=(await probe.boundingBox())!;await page.mouse.click(box.x+box.width-9,box.y+box.height-26);
		await expect.poll(()=>probe.evaluate(element=>element.scrollTop)).toBeGreaterThan(0);
		await page.mouse.click(box.x+box.width-26,box.y+box.height-9);
		await expect.poll(()=>probe.evaluate(element=>element.scrollLeft)).toBeGreaterThan(0);
		await probe.screenshot({path:join(tmpdir(),`cse-windows-scrollbar-${index}.png`)});
	}
	expect(shapes.size).toBeGreaterThanOrEqual(5);
	const before=await probe.evaluate(element=>getComputedStyle(element,"::-webkit-scrollbar-thumb").backgroundImage);
	await page.locator(".win-root").evaluate(element=>(element as HTMLElement).style.setProperty("--kit-primary","#ff00ff"));
	expect(await probe.evaluate(element=>getComputedStyle(element,"::-webkit-scrollbar-thumb").backgroundImage)).toBe(before);
});
