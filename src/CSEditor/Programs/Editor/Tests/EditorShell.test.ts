// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { flushPromises } from "@vue/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import type { JsonValue, StorageBackend } from "@cse/core/Engine/Storage/SettingsStorage";
import { Application, BrowserNative, ProgramLook, StartProgram } from "@cse/program";
import type { MenuController, StatusBarController, UiDocument, UiManifest, WindowController } from "@cse/ui";
import { WinKit } from "@cse/ui";
import CodeSurface from "../UIComponents/CodeSurface.vue";
import { CraftDark, EditorForm, Themes, WorkTabs } from "../Source/EditorForm";

const Content = join(import.meta.dirname, "../Content/UI");
const Manifest = JSON.parse(readFileSync(join(Content, "Ui.manifest.json"), "utf8")) as UiManifest;
const Documents = Object.fromEntries(Manifest.Documents.map((entry) => [entry.Path, readFileSync(join(Content, entry.Path), "utf8")]));

class KeepingBackend implements StorageBackend {
	public readonly Name = "Memory";
	public constructor(private readonly _kept: Record<string, JsonValue>) {}
	public async Load(): Promise<Record<string, JsonValue>> { return { ...this._kept }; }
	public async Write(key: string, value: JsonValue): Promise<void> { this._kept[key] = value; }
	public async Remove(key: string): Promise<void> { delete this._kept[key]; }
}

class Probe extends EditorForm {
	public static Last: Probe;
	public override OnConstruct(): void {
		Probe.Last = this;
		super.OnConstruct();
	}
}

async function Open(backend: KeepingBackend) {
	const mount = document.createElement("div");
	document.body.append(mount);
	const app = await StartProgram(mount, {
		Name: "Editor", Manifest, Documents, Native: new BrowserNative(), Storage: backend,
		Components: { "CodeSurface.vue": { default: CodeSurface } },
		Main: async () => { await Application.Run(Probe, "EditorShell"); },
	});
	await flushPromises();
	return { form: Probe.Last, doc: Application.Host.Manager.Get("EditorShell")!, unmount: () => app.unmount() };
}

const Status = (doc: UiDocument) => doc.Controller<StatusBarController>("Status").Panels[0]!.Text;
const Click = (doc: UiDocument, id: string) => doc.Controller<MenuController>("Menu").Invoke(id);

describe("editor shell", () => {
	afterEach(() => {
		document.body.replaceChildren();
	});

	it("opens on Craft dark, switches themes, and shows or hides a panel", async () => {
		expect(CraftDark).toBeGreaterThanOrEqual(0);
		const kept: Record<string, JsonValue> = {};
		const first = await Open(new KeepingBackend(kept));
		expect(ProgramLook()).toMatchObject({ Kit: WinKit.Craft, Tailwind: { Dark: true } });
		expect(first.doc.Controller<MenuController>("Menu").Find("open")!.Disabled).toBe(true);
		expect(first.doc.Controller<MenuController>("Menu").Find("theme")!.Items!.find((item) => item.Checked)!.Label).toBe("Craft (dark)");
		expect(Status(first.doc)).toBe("Scene");
		expect(first.doc.Controller<{ Properties: Record<string, unknown>; }>("CodeSurface").Properties["active"]).toBe(false);

		for (const tab of WorkTabs) {
			first.doc.Controller<{ Events: { Emit(name: string): void; }; }>(tab.Button).Events.Emit("click");
			expect(Status(first.doc)).toBe(tab.Label);
			expect(first.doc.Controller<WindowController>("WorkWindow").Title).toBe(tab.Label);
		}
		expect(first.doc.Controller<{ Properties: Record<string, unknown>; }>("CodeSurface").Properties["active"]).toBe(false);
		first.doc.Controller<{ Events: { Emit(name: string): void; }; }>("BtnCode").Events.Emit("click");
		expect(first.doc.Controller<{ Properties: Record<string, unknown>; }>("CodeSurface").Properties["active"]).toBe(true);
		first.doc.Controller<{ Events: { Emit(name: string): void; }; }>("BtnDesign").Events.Emit("click");
		expect(first.doc.Controller<{ Properties: Record<string, unknown>; }>("CodeSurface").Properties["active"]).toBe(false);
		expect(first.doc.Controller<{ Visible: boolean; }>("PageDesign").Visible).toBe(true);
		expect(first.doc.Controller<{ Visible: boolean; }>("PageScene").Visible).toBe(false);

		const light = Themes.findIndex((theme) => theme.Label === "Craft (light)");
		Click(first.doc, `theme-${light}`);
		expect(ProgramLook().Tailwind?.Dark).toBe(false);
		expect(kept["Editor.Theme"]).toBe("Craft (light)");
		expect(Status(first.doc)).toBe("Craft (light)");
		for (let index = 0; index < Themes.length; index++) Click(first.doc, `theme-${index}`);
		expect(ProgramLook().Kit).toBe(Themes.at(-1)!.Theme.Kit);

		Click(first.doc, "panel-GraphWindow");
		expect(first.doc.Controller<WindowController>("GraphWindow").Visible).toBe(false);
		expect(first.doc.Controller<MenuController>("Menu").Find("panel-GraphWindow")!.Checked).toBe(false);
		expect(Status(first.doc)).toBe("Graph hidden");
		Click(first.doc, "panel-GraphWindow");
		expect(first.doc.Controller<WindowController>("GraphWindow").Visible).toBe(true);
		expect(Status(first.doc)).toBe("Graph shown");

		first.doc.Controller<MenuController>("Menu").Events.Emit("invoke", { Id: "theme-99", Label: "Missing" });
		first.doc.Controller<MenuController>("Menu").Events.Emit("invoke", { Id: "elsewhere", Label: "Elsewhere" });
		first.form.ShowTab("nope");
		expect(Status(first.doc)).toBe("Graph shown");
		await Application.Host.Settings.Flush();
		first.unmount();

		const last = Themes.length - 1;
		const second = await Open(new KeepingBackend(kept));
		expect(ProgramLook().Kit).toBe(Themes[last]!.Theme.Kit);
		expect(second.doc.Controller<MenuController>("Menu").Find(`theme-${last}`)!.Checked).toBe(true);
		second.unmount();
	});
});
