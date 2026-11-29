// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as TemplateForm from "../../../../../Templates/Program/Source/MainForm";
import { main as TemplateMain } from "../../../../../Templates/Program/Source/Program";
import type { CSLabelController } from "@cse/ui";
import { flushPromises } from "@vue/test-utils";
import { h } from "vue";
import { describe, expect, it, vi } from "vitest";
import { CSMemoryBackend } from "@cse/core/Engine/Storage/SettingsStorage";
import type { ButtonController, TextBoxController, UiManifest } from "@cse/ui";
import { Application, BrowserNative, DefaultProgramTheme, Form, GApplication, NativeOf, ProgramLook, SetProgramTheme, StartProgram, type ProgramNative } from "../Source/Index";

const Layout = (name: string) => JSON.stringify({
	Format: 1, Name: name, Script: "",
	Root: {
		Name: "Root", Type: "canvas", X: 0, Y: 0, Width: 400, Height: 300, Props: {}, Children: [
			{ Name: "NameBox", Type: "textbox", X: 10, Y: 10, Width: 200, Height: 24, Props: { Text: "" } },
			{ Name: "GreetButton", Type: "button", X: 10, Y: 40, Width: 100, Height: 24, Props: { Text: "Greet" } },
		],
	},
});

function Native(): ProgramNative & { Quit: ReturnType<typeof vi.fn>; SetTitle: ReturnType<typeof vi.fn>; } {
	return {
		Args: vi.fn(async () => ["--flag", "file.txt"]),
		StartFiles: vi.fn(async () => []),
		OpenDialog: vi.fn(async () => ["C:/picked.txt"]),
		SaveDialog: vi.fn(async () => null),
		ReadText: vi.fn(async () => "one\ntwo"),
		ReadBytes: vi.fn(async () => new Uint8Array()),
		WriteText: vi.fn(async () => undefined),
		SetTitle: vi.fn(async () => undefined),
		OnOpenFiles: vi.fn(() => () => undefined),
		ProjectOf: vi.fn(async () => null),
		Files: new BrowserNative().Files,
		Quit: vi.fn(async () => undefined),
	};
}

class Greeter extends Form {
	public static Last: Greeter | null = null;
	public override OnConstruct(): void {
		Greeter.Last = this;
		this.On("GreetButton", "click", () => {
			const name = this.Widget<TextBoxController>("NameBox").Value;
			this.Settings.Set("Last", name);
			this.SetText("GreetButton", `Hi ${name}`);
		});
	}

	public Services() {
		return { Application: this.Application, Native: this.Native, Settings: this.Settings };
	}
}

const Manifest = (): UiManifest => ({ FileVersion: 1, Documents: [{ Id: "Main", Path: "Main.ui.json", Script: "" }, { Id: "Tool", Path: "Tool.ui.json", Script: "" }] });

describe("a program", () => {
	it("registers project components before main opens an existing document", async () => {
		const layout = JSON.parse(Layout("Main")); layout.Root.Children.push({Name:"Custom",Type:"project:Local",X:0,Y:80,Width:100,Height:30,Props:{}});
		const element = document.createElement("div");
		const app = await StartProgram(element, {Name:"Components",Manifest:Manifest(),Documents:{"Main.ui.json":JSON.stringify(layout)},Native:Native(),Storage:new CSMemoryBackend(),Components:{"Local.vue":{default:{ui:{name:"Local",category:"Game"},render:()=>h("span",{"data-local-component":""},"Local component")}}},Main:async()=>{await Application.Host.Manager.Show("Main");}});
		await flushPromises(); expect(element.querySelector("[data-local-component]")?.textContent).toBe("Local component"); app.unmount();
	});
	it("starts: its settings, its args, main, the main form in its theme; closing the main form ends it", async () => {
		const native = Native();
		const mount = document.createElement("div");
		document.body.append(mount);
		const startup = vi.fn();
		const exit = vi.fn();
		Application.Events.On("startup", startup);
		Application.Events.On("exit", exit);
		let args: string[] = [];
		const app = await StartProgram(mount, {
			Name: "Hello", Manifest: Manifest(), Documents: { "Main.ui.json": Layout("Main"), "Tool.ui.json": Layout("Tool") }, Native: native, Storage: new CSMemoryBackend(),
			Main: async (a) => {
				args = a;
				await Application.Run(Greeter, "Main");
			},
		});
		await flushPromises();
		expect(native.SetTitle).toHaveBeenCalledWith("Hello");
		expect(args).toEqual(["--flag", "file.txt"]);
		expect(Application.Args).toEqual(["--flag", "file.txt"]);
		expect(startup).toHaveBeenCalledWith(["--flag", "file.txt"]);
		expect(Application.MainForm).toBe("Main");
		expect(ProgramLook()).toEqual(DefaultProgramTheme);
		expect(mount.querySelector(".win-kit--bootstrap")).not.toBeNull();

		const main = Application.Host.Manager.Get("Main")!;
		main.Controller<TextBoxController>("NameBox").SetValue("Ann");
		main.Controller<ButtonController>("GreetButton").PerformClick();
		expect(main.Controller<ButtonController>("GreetButton").Label).toBe("Hi Ann");
		expect(Application.Host.Settings.Get("Last", "")).toBe("Ann");
		const services = Greeter.Last!.Services();
		expect(services.Application).toBe(Application);
		expect(GApplication).toBe(Application);
		expect(services.Native).toBe(native);

		// Another form, the same class twice: registered once.
		await Application.ShowForm(Greeter, "Tool");
		Application.Host.Manager.Hide("Tool");
		await Application.ShowForm(Greeter, "Tool");
		await expect(Application.ShowForm(Greeter, "Nope")).rejects.toThrow(/no UI document "Nope".*Main, Tool/);

		main.Close();
		await flushPromises();
		expect(exit).toHaveBeenCalledWith(0);
		expect(native.Quit).toHaveBeenCalledWith(0);
		await Application.Exit(3);
		expect(native.Quit).toHaveBeenCalledTimes(1);
		app.unmount();
	});

	it("wears the project's theme and changes it on the fly", async () => {
		const mount = document.createElement("div");
		const native = Native();
		native.SetChrome = vi.fn(async () => undefined);
		const app = await StartProgram(mount, {
			Name: "Themed", Manifest: Manifest(), Documents: { "Main.ui.json": Layout("Main") }, Native: native, Storage: new CSMemoryBackend(),
			Theme: { Kit: "tailwind", Theme: "xp-blue", Tailwind: { Accent: "indigo", Neutral: "zinc", Dark: true, Radius: "md" } },
			Main: () => undefined,
		});
		await flushPromises();
		expect(mount.querySelector(".win-kit--tailwind")).not.toBeNull();
		const title = mount.querySelector<HTMLElement>(".win-native-frame__title")!;
		expect(title.textContent).toBe("Themed");
		expect(title.classList.contains("win-window__titlebar")).toBe(true);
		SetProgramTheme({ Kit: "classic", Theme: "xp-blue" });
		await flushPromises();
		expect(ProgramLook().Tailwind).toBeUndefined();
		expect(mount.querySelector(".win-kit--classic")).not.toBeNull();
		expect(mount.querySelector(".win-native-frame")).not.toBeNull();
		SetProgramTheme({ Kit: "babylon", Theme: "xp-blue", Tailwind: { Accent: "indigo", Neutral: "zinc", Dark: true, Radius: "lg" } });
		SetProgramTheme({ Kit: "babylon", Theme: "xp-blue", Tailwind: { Accent: "indigo", Neutral: "zinc", Dark: false, Radius: "lg" } });
		SetProgramTheme({ Kit: "tailwind", Theme: "xp-blue", Tailwind: { Accent: "blue", Neutral: "gray", Dark: false, Radius: "sm" } });
		SetProgramTheme({ Kit: "bootstrap", Theme: "xp-blue", Tailwind: { Accent: "blue", Neutral: "gray", Dark: false, Radius: "sm" } });
		SetProgramTheme({ Kit: "quasar", Theme: "xp-blue", Tailwind: { Accent: "blue", Neutral: "gray", Dark: true, Radius: "sm" } });
		SetProgramTheme({ Kit: "craft", Theme: "xp-blue", Tailwind: { Accent: "blue", Neutral: "gray", Dark: true, Radius: "sm" } });
		SetProgramTheme({ Kit: "craft", Theme: "xp-blue", Tailwind: { Accent: "blue", Neutral: "gray", Dark: false, Radius: "sm" } });
		SetProgramTheme({ Kit: "bootstrap", Theme: "xp-blue" });
		app.unmount();
	});

	it("says which document is missing, and that it must start first", async () => {
		const mount = document.createElement("div");
		const app = await StartProgram(mount, {
			Name: "Broken", Manifest: Manifest(), Documents: {}, Native: Native(), Storage: new CSMemoryBackend(), Main: () => undefined,
		});
		await expect(Application.Run(Greeter, "Main")).rejects.toThrow(/Main.ui.json is not among the program's documents/);
		app.unmount();
		const fresh = new (Application.constructor as new () => typeof Application)();
		expect(() => fresh.Host).toThrow(/has not started/);
		expect(fresh.MainForm).toBeNull();
	});

	it("starts with the browser's stand-ins and IndexedDB when nothing else is given", async () => {
		const mount = document.createElement("div");
		const close = vi.spyOn(window, "close").mockImplementation(() => undefined);
		const app = await StartProgram(mount, { Name: "Plain", Manifest: Manifest(), Documents: {}, Main: () => undefined });
		expect(document.title).toBe("Plain");
		expect(Application.Host.Settings.Backend).toMatch(/IndexedDB|Memory/);
		await Application.Exit();
		expect(close).toHaveBeenCalled();
		app.unmount();
	});
});

describe("the browser's stand-in for the native side", () => {
	it("has no command line or dialogs, keeps files in memory, sets the tab's title, closes the tab", async () => {
		const close = vi.fn();
		const page = { close, document: { title: "" } };
		const native = new BrowserNative(page as never);
		expect(await native.Args()).toEqual([]);
		expect(await native.StartFiles()).toEqual([]);
		expect(await native.OpenDialog()).toEqual([]);
		expect(await native.SaveDialog()).toBeNull();
		await expect(native.ReadText("a.txt")).rejects.toThrow(/no a.txt/);
		await native.WriteText("a.txt", "x");
		expect(await native.ReadText("a.txt")).toBe("x");
		expect([...await native.ReadBytes("a.txt")]).toEqual([0x78]);
		await native.SetTitle("T");
		expect(page.document.title).toBe("T");
		native.OnOpenFiles()();
		expect(await native.ProjectOf()).toBeNull();
		await expect(native.Files.List("C:/project")).rejects.toThrow(/A browser has no folders/);
		native.Files.Watch("C:/project", () => undefined)();
		await native.Quit();
		expect(close).toHaveBeenCalled();
	});

	it("rejects a production browser without preload before starting the program", async () => {
		vi.stubEnv("DEV", false);
		try {
			const preload = Native();
			expect(NativeOf({ cseProgram: preload })).toBe(preload);
			expect(() => NativeOf({})).toThrow(/desktop Electron/);
			const mount = document.createElement("div");
			const main = vi.fn();
			await expect(StartProgram(mount, { Name: "Blocked", Manifest: Manifest(), Documents: {}, Main: main })).rejects.toThrow(/desktop Electron/);
			expect(main).not.toHaveBeenCalled();
			expect(mount.childElementCount).toBe(0);
		} finally { vi.unstubAllEnvs(); }
	});

	it("stands in only when the desktop app's preload isn't there", () => {
		const preload = Native();
		expect(NativeOf({ cseProgram: preload })).toBe(preload);
		expect(NativeOf({})).toBeInstanceOf(BrowserNative);
		expect(NativeOf()).toBeInstanceOf(BrowserNative);
	});
});

it("Program template exposes the canonical form with the same legacy constructor", () => {
	expect(TemplateForm.MainForm.name).toBe("CSMainForm");
	expect(Reflect.get(TemplateForm, "CSMainForm")).toBe(TemplateForm.MainForm);
});

it("Program template starts its canonical form under the authored document ID", async () => {
	const root = resolve(import.meta.dirname, "../../../../../Templates/Program/Content/UI");
	const manifest = JSON.parse(readFileSync(resolve(root, "Ui.manifest.json"), "utf8")) as UiManifest;
	const mount = document.createElement("div");
	const native = Native();
	const app = await StartProgram(mount, {
		Name: "TemplateProject",
		Manifest: manifest,
		Documents: { "MainForm.ui.json": readFileSync(resolve(root, "MainForm.ui.json"), "utf8") },
		Native: native,
		Storage: new CSMemoryBackend(),
		Main: TemplateMain,
	});
	try {
		await flushPromises();
		expect(GApplication.MainForm).toBe("MainForm");
		expect(GApplication.Host.Scripts.Names).toEqual(["Form:MainForm"]);
		expect(GApplication.Host.Scripts.Create("Form:MainForm")?.constructor.name).toBe("CSMainForm");
		expect(GApplication.Host.Scripts.Create("Form:MainForm")).toBeInstanceOf(TemplateForm.MainForm);
		const document = GApplication.Host.Manager.Get("MainForm")!;
		document.Controller<TextBoxController>("NameBox").SetValue("Ada");
		document.Controller<ButtonController>("GreetButton").PerformClick();
		expect(document.Controller<CSLabelController>("GreetingLabel").Label).toContain("Ada");
		document.Controller<ButtonController>("OpenButton").PerformClick();
		await flushPromises();
		expect(document.Controller<CSLabelController>("FileLabel").Label).toContain("C:/picked.txt");
		document.Close();
		await flushPromises();
		expect(native.Quit).toHaveBeenCalledWith(0);
	} finally {
		app.unmount();
	}
});
