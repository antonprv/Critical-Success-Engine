// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import type { WindowChromeApi } from "../../../Modules/Common/DesktopShell/Source/WindowChrome";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const Main = fileURLToPath(new URL("../../../Intermediate/Programs/Desktop/main.cjs", import.meta.url));
let sandbox = "";
let app: ElectronApplication;

/** Starts the app (its registry and home in a fresh folder); extra: its own arguments, as --ui-designer. */
async function Launch(...extra: string[]): Promise<ElectronApplication> {
	app = await electron.launch({
		// Chromium refuses its sandbox to root (a container): only then is it switched off.
		args: [...(process.getuid?.() === 0 ? ["--no-sandbox"] : []), Main, "--cse-profile", join(sandbox, "Profile"), ...extra],
		env: { ...process.env, CSE_PROJECTS_REGISTRY: join(sandbox, "Projects.json"), HOME: sandbox, CSE_HOME: sandbox },
	});
	return app;
}

test.beforeEach(() => {
	sandbox = mkdtempSync(join(tmpdir(), "cse-desktop-e2e-"));
});

test.afterEach(async () => {
	await app.close();
	rmSync(sandbox, { recursive: true, force: true });
});

const doc = (page: Page, id: string) => page.locator(`[data-ui="${id}"]`);
const button = (page: Page, id: string, name: string) => doc(page, id).locator(`[data-name="${name}"] button`);

test("the project browser adds an existing descriptor through the native file dialog", async () => {
	const window = await (await Launch()).firstWindow();
	await expect(doc(window, "ProjectBrowser")).toBeVisible();
	const file = await window.evaluate(async (location) => {
		const projects = (globalThis as unknown as { cse: { projects: {
			Create(options: { Template: string; Name: string; Location: string; }): Promise<{ File: string; }>;
			Remove(file: string): Promise<void>;
		}; }; }).cse.projects;
		const made = await projects.Create({ Template: "Blank", Name: "Imported", Location: location });
		await projects.Remove(made.File);
		return made.File;
	}, sandbox);
	await app.evaluate(({ dialog }, picked) => {
		dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
	}, file);
	await button(window, "ProjectBrowser", "RegisterButton").click();
	await expect(doc(window, "ProjectBrowser").locator('[data-name="Projects"]')).toContainText("Imported");
	await expect(doc(window, "ProjectBrowser").locator('[data-name="Status"]')).toContainText("Imported is listed");
	await expect(button(window, "ProjectBrowser", "OpenButton")).toBeEnabled();
	const enabledColor = await button(window, "ProjectBrowser", "RegisterButton").evaluate((element) => getComputedStyle(element).color);
	await expect.poll(() => button(window, "ProjectBrowser", "OpenButton").evaluate((element) => getComputedStyle(element).color)).toBe(enabledColor);
	await window.screenshot({ path: join(tmpdir(), "cse-audit-register-project.png") });
	await button(window, "ProjectBrowser", "RemoveButton").click();
	expect(existsSync(file)).toBe(true);
	await app.evaluate(({ dialog }) => {
		dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
	});
	await button(window, "ProjectBrowser", "RegisterButton").click();
	await expect(doc(window, "ProjectBrowser").locator('[data-name="Projects"] .win-listview__row')).toHaveCount(0);
});

test("the standalone designer shows a themed project chooser with an empty registry", async () => {
	const window = await (await Launch("--ui-designer")).firstWindow();
	const errors: string[] = [];
	window.on("pageerror", (error) => errors.push(error.message));
	await expect(window.locator(".win-root.win-kit--bootstrap.tw-dark")).toBeVisible();
	await expect(window.getByRole("dialog", { name: "Open project" })).toBeVisible();
	await expect(window.getByText("No projects yet. Create one in Project Manager.")).toBeVisible();
	await window.screenshot({ path: join(tmpdir(), "cse-designer-chooser.png") });
	expect(errors).toEqual([]);
});

test("the desktop app: the project browser creates a project from a template, opens it in a UI Designer window, wears any theme, forgets it", async () => {
	const window = await (await Launch()).firstWindow();
	await expect(doc(window, "ProjectBrowser")).toBeVisible();
	expect(await window.title()).toBe("Critical Success Engine - Projects");
	// the main window appears at once: its layer is the main one, with no animation playing in
	await expect(doc(window, "ProjectBrowser")).toHaveClass(/win-ui-host__layer--main/);
	await expect(window.locator(".win-ui-layer-enter-active")).toHaveCount(0);
	await expect(doc(window, "ProjectBrowser").locator('[data-name="Projects"] .win-listview__row')).toHaveCount(0);

	await button(window, "ProjectBrowser", "NewButton").click();
	const dialog = doc(window, "NewProject");
	await expect(dialog).toBeVisible();
	await expect(dialog.locator('[data-name="Location"] input')).toHaveValue(join(sandbox, "CSE Projects"));
	await dialog.locator('[data-name="Templates"] .win-listview__row', { hasText: "Coin Hunt" }).click();
	await expect(dialog.locator('[data-name="Description"]')).toContainText("coin");
	await dialog.locator('[data-name="Name"] input').fill("Moonrise");
	await expect(button(window, "NewProject", "CreateButton")).toBeEnabled();
	await window.screenshot({ path: "/tmp/shots/desktop-new-project.png" });
	await button(window, "NewProject", "CreateButton").click();
	await expect(dialog).toBeHidden();

	const file = join(sandbox, "CSE Projects", "Moonrise", "Moonrise.cseproject");
	const row = doc(window, "ProjectBrowser").locator('[data-name="Projects"] .win-listview__row');
	await expect(row).toHaveText([`Moonrise - CoinHunt (Collectathon) - ${file}`]);
	expect(existsSync(file)).toBe(true); // on disk, from the template
	expect(JSON.parse(readFileSync(join(sandbox, "Projects.json"), "utf8")).Projects.map((p: { File: string; }) => p.File)).toEqual([file]); // and the tools know it
	await expect(doc(window, "ProjectBrowser").locator('[data-name="Status"]')).toHaveText("Created Moonrise: the engine and the tools know it now.");

	await doc(window, "ProjectBrowser").locator('[data-name="Theme"] [role="combobox"]').click();
	await window.locator('.win-combobox__option', { hasText: "Tailwind (dark)" }).click();
	await expect(window.locator(".win-kit--tailwind")).toBeVisible();
	await expect(window.locator(".win-combobox__list")).toHaveCount(0); // the list has closed (its animation done)
	await window.screenshot({ path: "/tmp/shots/desktop-tailwind-dark.png" });

	await row.click();
	const designerOpens = app.waitForEvent("window");
	await button(window, "ProjectBrowser", "OpenButton").click();
	const designer = await designerOpens;
	await designer.waitForLoadState();
	expect(new URL(designer.url()).searchParams.get("project")).toBe(file);
	expect(app.windows()).toHaveLength(2); // a window of its own, not a tab

	await row.click();
	await button(window, "ProjectBrowser", "RemoveButton").click();
	await expect(row).toHaveCount(0);
	expect(existsSync(file)).toBe(true); // forgotten, not deleted
});

/** Creates a project from a template in the project browser, as a player would. */
async function CreateInBrowser(window: Page, template: string, name: string): Promise<string> {
	await button(window, "ProjectBrowser", "NewButton").click();
	const dialog = doc(window, "NewProject");
	await dialog.locator('[data-name="Templates"] .win-listview__row', { hasText: template }).click();
	await dialog.locator('[data-name="Name"] input').fill(name);
	await button(window, "NewProject", "CreateButton").click();
	await expect(dialog).toBeHidden();
	return join(sandbox, "CSE Projects", name, `${name}.cseproject`);
}

test("project Vue components appear in the palette, persist inspector values and render in Play", async () => {
	const browser = await (await Launch()).firstWindow();
	const file = await CreateInBrowser(browser,"Coin Hunt","Components");
	writeFileSync(join(file,"../UIComponents/Score.vue"), `<script setup>defineOptions({ui:{name:'Project score',category:'Gameplay',size:[180,60]}});defineProps({score:{type:Number,default:7,ui:'Score'}})</script><template><button data-project-score>{{score}}</button></template><style scoped>button{width:100%;height:100%;color:rgb(255,0,0)}</style>`);
	await doc(browser,"ProjectBrowser").locator(".win-listview__row").first().click();
	const opened = app.waitForEvent("window"); await button(browser,"ProjectBrowser","OpenButton").click(); const designer = await opened;
	const errors:string[]=[]; designer.on("pageerror",(error)=>errors.push(error.message));
	const group = designer.locator('details[data-group="Gameplay"]'); await group.locator("summary").click();
	await group.locator('[data-type="project:Score"]').click();
	await designer.locator('[data-prop="score"]').fill("42");
	await expect(designer.locator('.win-designer__canvas [data-project-score]')).toHaveText("42");
	await designer.locator(".win-designer").press("Control+s");
	await expect.poll(()=>JSON.parse(readFileSync(join(file,"../Content/UI/CoinHuntHud.ui.json"),"utf8")).Root.Children.some((node:{Type:string;Props:{score?:number}})=>node.Type==="project:Score"&&node.Props.score===42)).toBe(true);
	await designer.screenshot({path:join(tmpdir(),"cse-project-component-designer.png")});
	await designer.locator(".win-designer__toolbar .win-toolbar__button",{hasText:"Simulate"}).click();
	await designer.locator('[data-transport="play"]').click();
	await expect.poll(()=>app.context().pages().some((page)=>page.url().includes("player.html"))).toBe(true);
	const player = app.context().pages().find((page)=>page.url().includes("player.html"))!;
	await expect(player.locator("[data-project-score]")).toHaveText("42");
	await player.screenshot({path:join(tmpdir(),"cse-project-component-play.png")});
	// Query the native WebContents registry rather than visible pages: Stop hides the cached player.
	const playerIds = () => app.evaluate(({ webContents }) => webContents.getAllWebContents()
		.filter((contents) => contents.getURL().includes("/UIDesigner/player.html"))
		.map((contents) => contents.id));
	const initialIds = await playerIds();
	expect(initialIds).toHaveLength(1);
	await designer.locator('[data-transport="pause"]').click();
	await expect.poll(playerIds).toEqual(initialIds);
	await designer.locator('[data-transport="play"]').click();
	await expect(player.locator("[data-project-score]")).toHaveText("42");
	await expect.poll(playerIds).toEqual(initialIds);
	await designer.locator('[data-transport="stop"]').click();
	await expect.poll(playerIds).toEqual(initialIds);
	const nativeDesigner = await app.browserWindow(designer);
	await Promise.all([designer.waitForEvent("close"), nativeDesigner.evaluate((window) => window.close())]);
	await expect.poll(playerIds).toEqual([]);
	await expect(doc(browser, "ProjectBrowser")).toBeVisible();
	expect(errors).toEqual([]);
});

test("a broken project component offers Reload and recovers after the source is fixed", async () => {
	const browser = await (await Launch()).firstWindow(); const file = await CreateInBrowser(browser,"Coin Hunt","ComponentError");
	const component = join(file,"../UIComponents/Broken.vue"); writeFileSync(component,'<template><div v-model="value"/></template>');
	await doc(browser,"ProjectBrowser").locator(".win-listview__row").first().click();
	const opened = app.waitForEvent("window"); await button(browser,"ProjectBrowser","OpenButton").click(); const designer = await opened;
	await expect(designer.getByRole("alert")).toContainText("Could not open the project");
	await designer.screenshot({path:join(tmpdir(),"cse-project-component-error.png")});
	writeFileSync(component,'<script setup>defineOptions({ui:{name:"Fixed component",category:"Gameplay"}})</script><template><span>Fixed</span></template>');
	await designer.getByRole("button",{name:"Reload",exact:true}).click();
	await expect(designer.locator(".win-designer__document--current")).toHaveText("CoinHuntHud");
	await expect(designer.getByRole("alert")).toHaveCount(0);
});

test("the UI designer on a project: its documents, Ctrl+S saves into the project, a new document lands in the manifest", async () => {
	const window = await (await Launch()).firstWindow();
	await CreateInBrowser(window, "Coin Hunt", "Moonrise");
	await doc(window, "ProjectBrowser").locator(".win-listview__row").first().click();
	const opens = app.waitForEvent("window");
	await button(window, "ProjectBrowser", "OpenButton").click();
	const designer = await opens;
	await expect(designer.locator(".win-designer__project legend")).toHaveText("Project: Moonrise");
	await expect(designer).toHaveTitle("UI Designer - Moonrise");
	await expect(designer.locator(".win-designer__document--current")).toHaveText("CoinHuntHud");
	await designer.locator(".win-menubar__item", { hasText: "Theme" }).click();
	await designer.locator(".win-menu__item", { hasText: "Craft (dark)" }).click();
	await expect(designer.locator(".win-designer-root")).toHaveClass(/win-kit--craft/);
	await designer.locator(".win-designer__use-theme").click();
	await expect(designer.locator(".win-designer__project-theme")).toHaveText("Theme in the game: Craft blue, dark");
	expect(JSON.parse(readFileSync(join(sandbox, "CSE Projects/Moonrise/Moonrise.cseproject"), "utf8")).Ui.Theme.Kit).toBe("craft");

	const hud = join(sandbox, "CSE Projects/Moonrise/Content/UI/CoinHuntHud.ui.json");
	const before = JSON.parse(readFileSync(hud, "utf8")).Root.Children.length;
	await designer.locator(".win-designer__palette-item", { hasText: /^Button$/ }).click();
	await designer.locator(".win-designer").press("Control+s");
	await expect(designer.locator(".win-statusbar")).toContainText("Saved CoinHuntHud to Moonrise");
	expect(JSON.parse(readFileSync(hud, "utf8")).Root.Children.length).toBe(before + 1); // on disk, in the project

	await designer.locator('.win-designer__new-document input').fill("PauseMenu");
	await designer.locator(".win-designer__add-document").click();
	await expect(designer.locator(".win-designer__document--current")).toHaveText("PauseMenu");
	expect(existsSync(join(sandbox, "CSE Projects/Moonrise/Content/UI/PauseMenu.ui.json"))).toBe(true);
	const manifest = JSON.parse(readFileSync(join(sandbox, "CSE Projects/Moonrise/Content/UI/Ui.manifest.json"), "utf8"));
	// the template's documents (its own and the engine's screens it may restyle), then the new one
	const template = JSON.parse(readFileSync(new URL("../../../../Templates/CoinHunt/Content/UI/Ui.manifest.json", import.meta.url), "utf8"));
	expect(manifest.Documents.map((d: { Id: string; }) => d.Id))
		.toEqual([...template.Documents.map((d: { Id: string; }) => d.Id), "PauseMenu"]);
	await expect.poll(async () => {
		const theme = (await designer.locator(".win-designer__project-theme").boundingBox())!;
		const apply = (await designer.locator(".win-designer__use-theme").boundingBox())!;
		return theme.y + theme.height <= apply.y + 1;
	}).toBe(true);
	await designer.screenshot({ path: "/tmp/shots/desktop-designer-project.png" });
	// The left column fits its width: nothing in it (the project panel, the palette) pushes it sideways.
	expect(await designer.evaluate(() => { const side = document.querySelector('[data-dock="palette"]')!; return side.scrollWidth - side.clientWidth; })).toBeLessThanOrEqual(0);

	// The Code tab: the project's own code (its Source folder), edited in Monaco and saved to disk with Ctrl+S.
	await designer.locator('[data-view="code"]').click();
	await expect(designer.locator(".win-code__file", { hasText: "MoonriseModule.ts" })).toBeVisible();
	await designer.locator(".win-code__file", { hasText: "CoinHunt.ts" }).click();
	const lines = designer.locator(".win-code__editor .monaco-editor .view-lines");
	await expect(lines).toContainText("The scripts of the \"Coin Hunt\" sample game");
	// The project's real script, with its engine imports (@cse/core, @cse/ui/game): the editor knows them, no errors.
	await designer.waitForTimeout(4_000);
	await expect(designer.locator(".win-code__editor .squiggly-error")).toHaveCount(0);
	// The Code tab uses a fixed Monaco font size and omits the dock's size controls.
	const codePanel = designer.locator('[data-dock="center"]');
	await codePanel.getByRole("button", {name:"Panel menu",exact:true}).click();
	await expect(codePanel.locator(".win-window__previews")).toHaveCount(0);
	await expect(codePanel.locator('input[type="range"]')).toHaveCount(0);
	await expect(lines).toHaveCSS("font-size", "16px");
	await codePanel.getByRole("button", {name:"Panel menu",exact:true}).click();
	await lines.click();
	await designer.keyboard.press("Control+Home");
	await designer.keyboard.type("// Tuned in the code editor.\n");
	await expect(designer.locator(".win-code__tab--changed")).toHaveCount(1);
	await designer.locator(".win-menubar__item",{hasText:"Theme"}).click();await designer.locator(".win-menu__item",{hasText:"Windows 7 (Aero)"}).click();
	await expect(designer.locator(".win-code__editor .editor-scrollable > .scrollbar > .scra")).toHaveCount(4);
	const vertical = designer.locator(".win-code__editor .editor-scrollable > .scrollbar.vertical");
	await expect.poll(()=>vertical.evaluate(element=>getComputedStyle(element).opacity)).toBe("1");
	for(const [theme,radius]of [["Windows 98","0px"],["Windows XP (Blue)","3px"],["Windows 7 (Aero)","2px"]] as const){
		await designer.locator(".win-menubar__item",{hasText:"Theme"}).click();await designer.locator(".win-menu__item",{hasText:theme}).click();
		await expect.poll(()=>vertical.locator(":scope > .slider").evaluate(element=>getComputedStyle(element).borderRadius)).toBe(radius);
	}
	await expect(lines).toContainText("Tuned in the code editor.");await expect(designer.locator(".win-code__tab--changed")).toHaveCount(1);
	await expect(designer.locator(".win-menu")).toHaveCount(0);
	await designer.screenshot({path:join(tmpdir(),"cse-windows-monaco-scrollbars.png")});
	await designer.locator(".win-menubar__item",{hasText:"Theme"}).click();await designer.locator(".win-menu__item",{hasText:"Craft (dark)"}).click();
	await expect(designer.locator(".win-code__editor .editor-scrollable > .scrollbar > .scra")).toHaveCount(0);
	await expect(lines).toContainText("Tuned in the code editor.");await lines.click();
	await designer.keyboard.press("Control+s");
	await expect(designer.locator(".win-statusbar")).toContainText("Saved Source/Scripts/CoinHunt.ts");
	const script = readFileSync(join(sandbox, "CSE Projects/Moonrise/Source/Scripts/CoinHunt.ts"), "utf8");
	expect(script.startsWith("// Tuned in the code editor.\n")).toBe(true); // on disk, in the project
	await designer.screenshot({ path: "/tmp/shots/desktop-designer-code.png" });
});

test("the UI designer on its own (--ui-designer) asks which project the UI is for, then opens it", async () => {
	const browser = await (await Launch()).firstWindow();
	await CreateInBrowser(browser, "First Person", "Starfall");
	await app.close();
	const window = await (await Launch("--ui-designer")).firstWindow();
	const choice = window.locator(".win-designer__project-choice", { hasText: "Starfall" });
	await expect(choice).toBeVisible();
	await choice.click();
	await expect(window.locator(".win-designer__project legend")).toHaveText("Project: Starfall");
	await expect(window.locator(".win-designer__document--current")).toHaveText("FirstPersonHud");
});


test("the native frame follows the theme and controls its own window", async () => {
	const page = await (await Launch()).firstWindow();
	const frame = page.locator(".win-native-frame");
	const title = frame.locator(":scope > header");
	await expect(frame).toBeVisible();
	await expect(page.locator(".win-window__button--menu")).toHaveCount(0);
	const native = await app.browserWindow(page);
	if (process.platform === "win32") {
		// Native caption controls are outside the Chromium DOM. The real OS input
		// acceptance covers those buttons, drag/snap and DWM screenshots separately.
		const state = () => page.evaluate(() => (window as unknown as { cseWindow: WindowChromeApi; }).cseWindow.Command("state"));
		await expect(frame).toHaveClass(/win-native-frame--native-caption/);
		await expect(title).toHaveCount(0);
		expect(await native.evaluate((window) => window.isResizable())).toBe(true);
		expect(await state()).toMatchObject({ NativeCaption: true, Maximized: false, Fullscreen: false });
		for (const theme of ["Windows Vista (Aero)", "Windows 7 (Aero)", "Craft (dark)"]) {
			await doc(page, "ProjectBrowser").locator('[data-name="Theme"] [role="combobox"]').click();
			await page.locator(".win-combobox__option", { hasText: theme }).click();
			await expect(page.locator(".win-combobox__list")).toHaveCount(0);
			await expect(frame).toHaveClass(/win-native-frame--native-caption/);
			await expect(frame).not.toHaveClass(/win-native-frame--aero/);
			await expect(title).toHaveCount(0);
		}
		await expect(page.locator(".win-kit--craft")).toBeVisible();
		const restoredBounds = await native.evaluate((window) => window.getBounds());
		await native.evaluate((window) => window.maximize());
		await expect.poll(async () => (await state()).Maximized).toBe(true);
		await native.evaluate((window) => window.unmaximize());
		await expect.poll(async () => (await state()).Maximized).toBe(false);
		await expect.poll(() => native.evaluate((window) => window.getBounds())).toEqual(restoredBounds);
		await page.evaluate(() => (window as unknown as { cseWindow: WindowChromeApi; }).cseWindow.Command("minimize"));
		await expect.poll(() => native.evaluate((window) => window.isMinimized())).toBe(true);
		await native.evaluate((window) => window.restore());
		await page.keyboard.press("F11");
		await expect.poll(async () => (await state()).Fullscreen).toBe(true);
		await expect(frame).toHaveClass(/win-native-frame--fullscreen/);
		await page.keyboard.press("F11");
		await expect.poll(async () => (await state()).Fullscreen).toBe(false);
		await expect(frame).not.toHaveClass(/win-native-frame--fullscreen/);
		await expect(title).toHaveCount(0);
		await expect.poll(() => page.evaluate(() => Math.round(document.querySelector(".win-native-frame")!.getBoundingClientRect().width) === innerWidth)).toBe(true);
		await page.screenshot({ path: join(tmpdir(), "cse-themed-native-frame.png") });
		await app.evaluate(({ BrowserWindow }) => { new BrowserWindow({ show: false }); });
		await Promise.all([page.waitForEvent("close"), native.evaluate((window) => window.close())]);
		return;
	}
	expect(await title.evaluate((element) => getComputedStyle(element).getPropertyValue("-webkit-app-region"))).toBe("drag");
	const before = await title.evaluate((element) => getComputedStyle(element).backgroundColor);

	await doc(page, "ProjectBrowser").locator('[data-name="Theme"] [role="combobox"]').click();
	await page.locator(".win-combobox__option", { hasText: "Craft (dark)" }).click();
	await expect(page.locator(".win-kit--craft")).toBeVisible();
	await expect(frame).not.toHaveClass(/win-native-frame--aero/);

	expect(await title.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe(before);
	const restoredBounds = await native.evaluate((window) => window.getBounds());
	await title.getByRole("button", { name: "Maximize", exact: true }).click();
	await expect.poll(() => page.evaluate(() => (window as unknown as { cseWindow: WindowChromeApi; }).cseWindow.Command("state").then((state) => state.Maximized))).toBe(true);
	await expect(title.getByRole("button", { name: "Restore", exact: true })).toBeVisible();
	await title.getByRole("button", { name: "Restore", exact: true }).click();
	await expect(title.getByRole("button", { name: "Maximize", exact: true })).toBeVisible();
	await expect.poll(() => native.evaluate((window) => window.getBounds())).toEqual(restoredBounds);
	await title.getByRole("button", { name: "Minimize", exact: true }).click();
	await expect.poll(() => native.evaluate((window) => window.isMinimized())).toBe(true);
	await native.evaluate((window) => window.restore());
	await native.evaluate((window) => window.setBounds({ width: 1024, height: 720 }));
	await expect.poll(() => page.evaluate(() => Math.round(document.querySelector(".win-native-frame")!.getBoundingClientRect().width) === innerWidth)).toBe(true);
	await native.evaluate((window) => window.setFullScreen(true));
	await expect(title).toBeHidden();
	await native.evaluate((window) => window.setFullScreen(false));
	await expect(title).toBeVisible();
	await page.screenshot({ path: join(tmpdir(), "cse-themed-native-frame.png") });
	// Keep the process alive while checking that Close destroys exactly this window.
	await app.evaluate(({ BrowserWindow }) => { new BrowserWindow({ show: false }); });
	await Promise.all([page.waitForEvent("close"), title.getByRole("button", { name: "Close", exact: true }).click()]);
});
