// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { readFileSync as readText } from "node:fs";
import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import ts from "typescript";
import { ParseLayout } from "@cse/ui";
import { CompileContracts } from "../../../../CSEngine/Modules/Scripting/Source/Contracts/Index.ts";
import type { FJsonValue, IStorageBackend } from "@cse/core/Engine/Storage/SettingsStorage";
import { Application, BrowserNative, StartProgram } from "@cse/program";
import type { StatusBarController, CSUiDocument, UiManifest } from "@cse/ui";
import { ContentMenu, CreateDraft } from "../../../Modules/ContentBrowser/Source/Factories";
import { CSContentFolderIndex, FolderIndex } from "../../../Modules/ContentBrowser/Source/Folders";
import { DiagnoseImport } from "../../../Modules/ContentBrowser/Source/ImportDiagnostics";
import { CreateContentAsset, CreateNewFile, CreateNewFolder, ReadContentAsset, ReadFolderStore, ReadProjectText, RenameProjectEntry, WriteFolderStore } from "../../../Modules/ContentBrowser/Source/ProjectStore";
import { ClassifyEntry } from "../../../Modules/ContentBrowser/Source/Providers";
import BrowserList from "../UIComponents/BrowserList.vue";
import CodeHost from "../UIComponents/CodeHost.vue";
import CodeSurface from "../UIComponents/CodeSurface.vue";
import DesignerHost from "../UIComponents/DesignerHost.vue";
import GraphList from "../UIComponents/GraphList.vue";
import InspectorPane from "../UIComponents/InspectorPane.vue";
import DesignPreview from "../UIComponents/DesignPreview.vue";
import PluginSurface from "../UIComponents/PluginSurface.vue";
import SceneMap from "../UIComponents/SceneMap.vue";
import ViewportHost from "../UIComponents/ViewportHost.vue";
import GameHost from "../UIComponents/GameHost.vue";
import { EditorForm } from "../Source/EditorForm";

it("reads binary assets only inside the real Content directory", () => {
	const root = mkdtempSync(join(tmpdir(), "cse-assets-"));
	const outside = mkdtempSync(join(tmpdir(), "cse-outside-"));
	try {
		mkdirSync(join(root, "Content")); mkdirSync(join(root, "Source"));
		writeFileSync(join(root, "Content", "mesh.bin"), Buffer.from([0, 255, 12]));
		writeFileSync(join(root, "Source", "secret.bin"), Buffer.from([9]));
		writeFileSync(join(outside, "secret.bin"), Buffer.from([8]));
		symlinkSync(join(root, "Source"), join(root, "Content", "SourceLink"), "junction");
		symlinkSync(outside, join(root, "Content", "Escape"), "junction");
		expect(ReadContentAsset(root, "Content/mesh.bin")).toEqual(Buffer.from([0, 255, 12]));
		expect(CreateContentAsset(root, "Content/new.glb", new Uint8Array([0, 255, 42]))).toEqual({ Path: "Content/new.glb" });
		expect(ReadContentAsset(root, "Content/new.glb")).toEqual(Buffer.from([0, 255, 42]));
		expect(CreateContentAsset(root, "Content/new.glb", new Uint8Array([9]))).toMatchObject({ Code: "conflict" });
		expect(ReadContentAsset(root, "Content/new.glb")).toEqual(Buffer.from([0, 255, 42]));
		for (const path of ["Source/new.glb", "Content/../Source/new.glb", "Content/SourceLink/new.glb", "Content/Escape/new.glb"]) {
			expect(CreateContentAsset(root, path, new Uint8Array([9]))).toMatchObject({ Code: "denied" });
		}
		for (const path of ["Source/secret.bin", "Content/../Source/secret.bin", "Content/SourceLink/secret.bin", "Content/Escape/secret.bin", "Content/missing.bin", "Content/"]) {
			expect(ReadContentAsset(root, path)).toBeNull();
		}
		const redirected = join(root, "Redirected");
		mkdirSync(redirected); mkdirSync(join(redirected, "Source"));
		writeFileSync(join(redirected, "Source", "secret.bin"), Buffer.from([7]));
		symlinkSync(join(redirected, "Source"), join(redirected, "Content"), "junction");
		expect(ReadContentAsset(redirected, "Content/secret.bin")).toBeNull();
		expect(CreateContentAsset(redirected, "Content/new.glb", new Uint8Array([9]))).toMatchObject({ Code: "denied" });
	} finally { rmSync(root, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); }
});

describe("content browser templates", () => {
	it("uses the canonical constructor", () => {
		expect(FolderIndex).toBe(CSContentFolderIndex);
		expect(CSContentFolderIndex.name).toBe("CSContentFolderIndex");
	});

	it("preserves folder IDs on disk and refuses renames when the destination or metadata is invalid", () => {
		const root = mkdtempSync(join(tmpdir(), "cse-rename-"));
		const from = "Content/Art/";
		const to = "Content/Models/";
		const folder = { Id: "folder-3", Path: `${from}Nested/`, Color: "Gold" };
		const store = { Next: 4, Folders: [folder] };
		const asset = "lamp asset";
		try {
			mkdirSync(join(root, from, "Nested"), { recursive: true });
			mkdirSync(join(root, "Content", "Taken"));
			writeFileSync(join(root, from, "Nested", "Lamp.glb"), asset);
			expect(WriteFolderStore(root, store)).toEqual({ Path: ".editor/folders.json" });
			expect(RenameProjectEntry(root, from, "Taken")).toMatchObject({ Code: "conflict" });
			expect(ReadFolderStore(root)).toEqual({ Store: store });
			expect(readFileSync(join(root, from, "Nested", "Lamp.glb"), "utf8")).toBe(asset);

			writeFileSync(join(root, ".editor", "folders.json"), "{");
			expect(RenameProjectEntry(root, from, "Models")).toMatchObject({ Code: "io" });
			expect(existsSync(join(root, from, "Nested", "Lamp.glb"))).toBe(true);
			expect(existsSync(join(root, to))).toBe(false);

			expect(WriteFolderStore(root, store)).toEqual({ Path: ".editor/folders.json" });
			expect(RenameProjectEntry(root, from, "Models")).toEqual({ Path: to });
			expect(existsSync(join(root, from))).toBe(false);
			expect(readFileSync(join(root, to, "Nested", "Lamp.glb"), "utf8")).toBe(asset);
			expect(ReadFolderStore(root)).toEqual({ Store: { Next: 4, Folders: [{ ...folder, Path: `${to}Nested/` }] } });
		} finally { rmSync(root, { recursive: true, force: true }); }
	});

	it("passes the chosen model and current Content folder to import", async () => {
		const browser = mount(BrowserList, { props: { mode: "content", content: "[]", source: "[]", colors: "[]" } });
		await browser.get("[data-browser-list]").trigger("keydown", { key: "F10", shiftKey: true });
		const importItem = browser.findAll("[data-browser-menu] [role='menuitem']").find((item) => item.text() === "Import");
		expect(importItem).toBeDefined();
		await importItem!.trigger("click");
		const file = new File(["{}"], "model.gltf", { type: "model/gltf+json" });
		const input = browser.get("input[type=file]");
		Object.defineProperty(input.element, "files", { configurable: true, value: [file] });
		await input.trigger("change");
		expect(browser.emitted("import")?.[0]?.[0]).toEqual({ Folder: "Content/", File: file });
		browser.unmount();
	});

	it("passes a selected model folder to the import action", async () => {
		const browser = mount(BrowserList, { props: { mode: "content", content: "[]", source: "[]", colors: "[]" } });
		await browser.get("[data-browser-list]").trigger("keydown", { key: "F10", shiftKey: true });
		const item = browser.findAll("[data-browser-menu] [role='menuitem']").find((entry) => entry.text() === "Import model folder…");
		expect(item).toBeDefined(); await item!.trigger("click");
		const file = new File(["{}"], "model.gltf");
		const input = browser.get("input[webkitdirectory]");
		Object.defineProperty(input.element, "files", { configurable: true, value: [file] });
		await input.trigger("change");
		expect(browser.emitted("importFolder")?.[0]?.[0]).toEqual({ Folder: "Content/", Files: [file] });
		browser.unmount();
	});

	it("places a template in the chosen folder and keeps folder identity on disk", () => {
		expect(ClassifyEntry("Library/Engine/Widget.ui.json")).toMatchObject({ ReadOnly: true });
		const component = CreateDraft("ts-component", "Watcher", "Source/Nested/");
		expect(component).toMatchObject({ Path: "Source/Nested/Watcher.ts" });
		expect("Text" in component && component.Text).toContain("import { Component }");
		expect("Text" in component && component.Text).toContain("export class Watcher");
		const csharp = CreateDraft("csharp-component", "Watcher", "Source/Nested/");
		expect("Text" in csharp && csharp.Text).toContain("using CSEngine;");
		expect("Text" in csharp && csharp.Text).toContain("namespace TemplateProject;");
		expect("Text" in csharp && csharp.Text).toContain("public sealed class Watcher : Component");
		expect(CreateDraft("ui-document", "Hud", "Content/UI/Nested/")).toMatchObject({ Path: "Content/UI/Nested/Hud.ui.json" });
		const map = CreateDraft("map", "Arena", "Content/Maps/");
		expect(ContentMenu).toContainEqual(["map", "New map"]);
		if ("Error" in map) throw new Error(map.Error);
		expect(map.Path).toBe("Content/Maps/Arena.csemap");
		expect(JSON.parse(map.Text)).toMatchObject({ version: 1, name: "Arena", entities: [] });
		expect(CreateDraft("map", "Arena", "Source/")).toHaveProperty("Error");
		expect(CreateDraft("js-script", "Watcher", "Source/")).toEqual({ Error: "JS is not supported until a build adapter exists." });
		expect(CreateDraft("animation", "Walk", "Content/")).toEqual({ Error: "That item needs a module schema before it can be created." });
		expect(CreateDraft("contract", "Round", "Library/Shared/")).toEqual({ Error: "A library is read-only. Copy the item into the project first." });
		expect(DiagnoseImport("Hero.tex").Diagnostic).toContain("TEX dialect is unknown");
		expect(DiagnoseImport("Hero.glb").Ok).toBe(false);

		const folders = new CSContentFolderIndex();
		const first = folders.Set("Content/A/", "Gold");
		expect("Id" in first && first.Id).toBe("folder-1");
		folders.Set("Content/A/B/", "Blue");
		expect(folders.Move("Content/A/", "Content/C/")).toBe(true);
		expect(folders.Rows().map((row) => row.Path).sort()).toEqual(["Content/C/", "Content/C/B/"]);
		expect(folders.Rows().find((row) => row.Path === "Content/C/")?.Id).toBe("folder-1");
		folders.Set("Content/Taken/", "Red");
		const occupied = folders.Rows().find((row) => row.Path === "Content/Taken/");
		expect(folders.Copy("Content/C/", "Content/Taken/")).toEqual({ Error: "That folder is already there." });
		expect(folders.Rows().find((row) => row.Path === "Content/Taken/")).toEqual(occupied);
		expect(folders.Set("Content/File.txt", "Gold")).toEqual({ Error: "Color applies to a folder." });
		folders.Load(folders.Snapshot());
		expect(folders.Color("Content/C/")).toBe("Gold");

		const root = mkdtempSync(join(tmpdir(), "cse-browser-"));
		try {
			expect(CreateNewFolder(root, "Content/")).toEqual({ Path: "Content/" });
			expect(CreateNewFolder(root, "Content/Nested/")).toEqual({ Path: "Content/Nested/" });
			expect("Error" in CreateNewFolder(root, "Content/Nested/")).toBe(true);
			const written = CreateNewFile(root, "Content/Nested/Hud.ui.json", "{ \"Name\": \"Hud\" }\n");
			expect(written).toEqual({ Path: "Content/Nested/Hud.ui.json" });
			expect("Error" in CreateNewFile(root, "Content/Nested/Hud.ui.json", "nope")).toBe(true);
			expect(ReadProjectText(root, "Content/Nested/Hud.ui.json")).toContain("Hud");
			expect(WriteFolderStore(root, folders.Snapshot())).toEqual({ Path: ".editor/folders.json" });
			expect(WriteFolderStore(root, folders.Snapshot())).toEqual({ Path: ".editor/folders.json" });
			const again = new CSContentFolderIndex();
			const saved = ReadFolderStore(root);
			expect("Store" in saved && again.Load(saved.Store)).toBe(true);
			expect(again.Color("Content/C/")).toBe("Gold");
			expect(again.Rows().find((row) => row.Path === "Content/C/")?.Id).toBe("folder-1");
			expect(readFileSync(join(root, "Content", "Nested", "Hud.ui.json"), "utf8")).toContain("Hud");
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});

describe("project write boundary", () => {
	it("rejects library, traversal, absolute paths and a junction, and keeps a damaged color list", () => {
		const outside = mkdtempSync(join(tmpdir(), "cse-outside-"));
		const root = mkdtempSync(join(tmpdir(), "cse-root-"));
		try {
			mkdirSync(join(root, "Source"));
			mkdirSync(join(root, "Content"));
			symlinkSync(outside, join(root, "Source", "Escape"), "junction");
			expect(CreateNewFile(root, "Source/Escape/pwned.txt", "x")).toMatchObject({ Code: "denied" });
			expect(existsSync(join(outside, "pwned.txt"))).toBe(false);
			mkdirSync(join(root, "Library"));
			mkdirSync(join(root, "Library", "Shared"));
			symlinkSync(join(root, "Library", "Shared"), join(root, "Source", "ToLib"), "junction");
			symlinkSync(join(root, "Library", "Shared"), join(root, "Content", "ToLib"), "junction");
			expect(CreateNewFile(root, "Source/ToLib/pwned.txt", "x")).toMatchObject({ Code: "denied" });
			expect(CreateNewFolder(root, "Content/ToLib/Nested/")).toMatchObject({ Code: "denied" });
			expect(existsSync(join(root, "Library", "Shared", "pwned.txt"))).toBe(false);
			expect(existsSync(join(root, "Library", "Shared", "Nested"))).toBe(false);
			symlinkSync(join(root, "Content"), join(root, ".editor"), "junction");
			expect(WriteFolderStore(root, { Next: 2, Folders: [{ Id: "folder-1", Path: "Content/Ok/", Color: "Gold" }] })).toMatchObject({ Code: "denied" });
			expect(existsSync(join(root, "Content", "folders.json"))).toBe(false);
			rmdirSync(join(root, ".editor"));
			expect(CreateNewFolder(root, "Library/Shared/")).toMatchObject({ Code: "denied" });
			expect(CreateNewFile(root, "C:/Windows/note.txt", "x")).toMatchObject({ Code: "denied" });
			expect(CreateNewFile(root, "/etc/passwd", "x")).toMatchObject({ Code: "denied" });
			expect(CreateNewFile(root, "Source/../outside.txt", "x")).toMatchObject({ Code: "denied" });
			expect(CreateNewFile(root, "Source/A.txt", "one")).toMatchObject({ Path: "Source/A.txt" });
			expect(CreateNewFile(root, "Source/A.txt", "two")).toMatchObject({ Code: "conflict" });
			expect(readFileSync(join(root, "Source", "A.txt"), "utf8")).toBe("one");
			const reserved = CreateNewFile(root, `Source/${"a".repeat(300)}.txt`, "x");
			expect(reserved).toMatchObject({ Code: "io" });
			expect("Error" in reserved && reserved.Error).not.toContain("already in the project");
			mkdirSync(join(root, ".editor"));
			writeFileSync(join(root, ".editor", "folders.json"), "{");
			expect(ReadFolderStore(root)).toMatchObject({ Code: "damaged" });
			expect(readFileSync(join(root, ".editor", "folders.json"), "utf8")).toBe("{");
			expect(WriteFolderStore(root, { Next: 1.5, Folders: [] })).toMatchObject({ Code: "denied" });
			expect(readFileSync(join(root, ".editor", "folders.json"), "utf8")).toBe("{");
		} finally {
			try { rmdirSync(join(root, ".editor")); } catch { /* a real directory is removed with the root */ }
			rmSync(outside, { recursive: true, force: true });
			rmSync(root, { recursive: true, force: true });
		}
	});

	it("parses the generated contract, TypeScript, C# and UI document", () => {
		const contract = CreateDraft("contract", "Round", "Source/");
		expect("Text" in contract).toBe(true);
		if (!("Text" in contract)) return;
		expect(CompileContracts([{ Path: "Round.contract", Text: contract.Text }], { CSharp: true }).Diagnostics).toEqual([]);
		const ui = CreateDraft("ui-document", "Hud", "Content/");
		if (!("Text" in ui)) throw new Error("missing ui");
		expect(ParseLayout(ui.Text).Name).toBe("Hud");
		const script = CreateDraft("ts-component", "Watcher", "Source/");
		if (!("Text" in script)) throw new Error("missing script");
		const file = join(tmpdir(), "cse-watcher.ts");
		writeFileSync(file, script.Text);
		const core = join(import.meta.dirname, "../../../../CSEngine/Core");
		const options: ts.CompilerOptions = {
			strict: true,
			target: ts.ScriptTarget.ES2022,
			module: ts.ModuleKind.ESNext,
			moduleResolution: ts.ModuleResolutionKind.Bundler,
			baseUrl: core,
			paths: { "@cse/core/Engine/*": ["Source/Engine/*"] },
			skipLibCheck: true,
			noEmit: true,
		};
		const program = ts.createProgram([file], options);
		const own = ts.getPreEmitDiagnostics(program).filter((item) => item.file?.fileName.replaceAll("\\", "/").endsWith("cse-watcher.ts"));
		expect(own.map((item) => ts.flattenDiagnosticMessageText(item.messageText, "\n"))).toEqual([]);
		const dir = join(import.meta.dirname, "../../../../CSEngine/Modules/Scripting/CSharp");
		const csharpFile = join(dir, "BrowserTemplateCheck.cs");
		try {
			const csharp = CreateDraft("csharp-component", "Watcher", "Source/");
			if (!("Text" in csharp)) throw new Error("missing csharp");
			writeFileSync(csharpFile, csharp.Text);
			const project = join(dir, "CSEngine.Scripting.csproj");
			const built = spawnSync("dotnet", ["build", project, "-m:1", "--disable-build-servers", "-v", "q", "--nologo"], { encoding: "utf8" });
			expect(built.status, built.stdout + built.stderr).toBe(0);
		} finally {
			rmSync(csharpFile, { force: true });
		}
	}, 120000);

	it("lists every source and content type from the menu", async () => {
		const source = mount(BrowserList, { props: { mode: "source", source: "[]", content: "[]", colors: "[]" } });
		await source.get("[data-browser-list]").trigger("keydown", { key: "F10", shiftKey: true });
		const sourceLabels = source.findAll("[data-browser-menu] [role='menuitem']").map((item) => item.text());
		expect(sourceLabels).toEqual(expect.arrayContaining(["New folder", "New contract", "New C# script", "New C# component", "New TS script", "New TS component", "JS script", "JS component", "New CSTables", "New data asset", "Import"]));
		source.unmount();
		const content = mount(BrowserList, { props: { mode: "content", source: "[]", content: "[]", colors: "[]" } });
		await content.get("[data-browser-list]").trigger("contextmenu");
		const contentLabels = content.findAll("[data-browser-menu] [role='menuitem']").map((item) => item.text());
		expect(contentLabels).toEqual(expect.arrayContaining(["New folder", "New CSTables", "New data asset", "New UI document", "Import"]));
		expect(contentLabels).not.toContain("New contract");
		content.unmount();
	});
});

const Content = join(import.meta.dirname, "../Content/UI");
const Manifest = JSON.parse(readText(join(Content, "Ui.manifest.json"), "utf8")) as UiManifest;
const Documents = Object.fromEntries(Manifest.Documents.map((entry) => [entry.Path, readText(join(Content, entry.Path), "utf8")]));

class KeepingBackend implements IStorageBackend {
	public readonly Name = "Memory";
	public constructor(private readonly _kept: Record<string, FJsonValue>) {}
	public async Load(): Promise<Record<string, FJsonValue>> { return { ...this._kept }; }
	public async Write(key: string, value: FJsonValue): Promise<void> { this._kept[key] = value; }
	public async Remove(key: string): Promise<void> { delete this._kept[key]; }
}

class Probe extends EditorForm {
	public static Last: Probe;
	public override OnConstruct(): void {
		Probe.Last = this;
		super.OnConstruct();
	}
}

const Status = (doc: CSUiDocument) => doc.Controller<StatusBarController>("Status").Panels[0]!.Text;

async function MountContentBrowser() {
	const mount = document.createElement("div");
	document.body.append(mount);
	const app = await StartProgram(mount, {
		Name: "Editor", Manifest, Documents, Native: new BrowserNative(), Storage: new KeepingBackend({}),
		Components: {
			"CodeSurface.vue": { default: CodeSurface },
			"CodeHost.vue": { default: CodeHost },
			"DesignerHost.vue": { default: DesignerHost },
			"GraphList.vue": { default: GraphList },
			"InspectorPane.vue": { default: InspectorPane },
			"BrowserList.vue": { default: BrowserList },
			"DesignPreview.vue": { default: DesignPreview },
			"PluginSurface.vue": { default: PluginSurface },
			"SceneMap.vue": { default: SceneMap },
			"ViewportHost.vue": { default: ViewportHost },
			"GameHost.vue": { default: GameHost },
		},
		Main: async () => { await Application.Run(Probe, "EditorShell"); },
	});
	await flushPromises();
	return { app, form: Probe.Last, doc: Application.Host.Manager.Get("EditorShell")! };
}

describe("content browser commands", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		document.body.replaceChildren();
	});

	it("lists an item only after the host writes it", async () => {
		const writes: string[] = [];
		let failSave = false;
		vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
			const href = String(url);
			if (href === "/cse-create") {
				const body = JSON.parse(String(init?.body)) as { Path?: string; };
				if (body.Path === "Content/Taken/") return Response.json({ Error: "That name is already in the project." }, { status: 409 });
				writes.push(body.Path ?? "");
				return Response.json({ Path: body.Path });
			}
			if (href === "/cse-folders" && init?.method === "POST") {
				if (failSave) return Response.json({ Error: "The folder colors could not be saved." }, { status: 500 });
				return Response.json({ Path: ".editor/folders.json" });
			}
			if (href === "/cse-folders") {
				if (failSave) return Response.json({ Error: "The folder list could not be read." }, { status: 500 });
				return Response.json({ Next: 4, Folders: [{ Id: "folder-3", Path: "Content/Kept/", Color: "Blue" }] });
			}
			if (href.startsWith("/cse-text")) return new Response("{\n  \"Format\": 1,\n  \"Name\": \"Hud\"\n}", { status: 200 });
			return new Response("", { status: 404 });
		});
		const { app, form, doc } = await MountContentBrowser();
		await form.CreateBrowserItem("{");
		expect(Status(doc)).toBe("That item could not be created.");
		await form.CreateBrowserItem(JSON.stringify({ Kind: 1, Name: 1 }));
		expect(Status(doc)).toBe("Use a name that starts with a letter.");
		expect(writes).toEqual([]);
		await form.CreateBrowserItem(JSON.stringify({ Kind: "js-script", Name: "Watcher", Folder: "Source/" }));
		expect(Status(doc)).toContain("not supported");
		expect(writes).toEqual([]);
		await form.CreateBrowserItem(JSON.stringify({ Kind: "folder", Name: "Taken", Folder: "Content/" }));
		expect(Status(doc)).toBe("That name is already in the project.");
		expect(doc.Controller<{ Properties: Record<string, string>; }>("BrowserList").Properties["content"]).not.toContain("Content/Taken/");
		await form.CreateBrowserItem(JSON.stringify({ Kind: "folder", Name: "Nested", Folder: "Content/" }));
		expect(Status(doc)).toBe("Content/Nested/");
		await form.CreateBrowserItem(JSON.stringify({ Kind: "ui-document", Name: "Hud", Folder: "Content/Nested/" }));
		expect(Status(doc)).toBe("Content/Nested/Hud.ui.json");
		expect(writes).toContain("Content/Nested/Hud.ui.json");
		form.ImportBrowserItem("Hero.tex");
		expect(Status(doc)).toContain("TEX dialect is unknown");
		await form.ColorFolder("{");
		expect(Status(doc)).toBe("Select a folder first.");
		await form.ColorFolder(JSON.stringify({ Path: 1, Color: 1 }));
		expect(Status(doc)).toBe("Select a folder first.");
		await form.ColorFolder(JSON.stringify({ Path: "Content/Nested/Hud.ui.json", Color: "Gold" }));
		expect(Status(doc)).toBe("Color applies to a folder.");
		await form.ColorFolder(JSON.stringify({ Path: "Content/Nested/", Color: "Gold" }));
		expect(Status(doc)).toBe("Content/Nested/");
		expect(doc.Controller<{ Properties: Record<string, string>; }>("BrowserList").Properties["colors"]).toContain("Gold");
		await form.ResetFolderColor("");
		expect(Status(doc)).toBe("Select a folder first.");
		await form.ResetFolderColor("Content/Nested/");
		expect(Status(doc)).toBe("Color reset");
		await form.LoadFolders();
		expect(doc.Controller<{ Properties: Record<string, string>; }>("BrowserList").Properties["colors"]).toContain("folder-3");
		const browser = doc.Controller<{ Events: { Emit(name: string, value?: unknown): void; }; }>("BrowserList");
		browser.Events.Emit("create", JSON.stringify({ Kind: "folder", Name: "FromMenu", Folder: "Content/" }));
		browser.Events.Emit("import", "Hero.tex");
		browser.Events.Emit("color", JSON.stringify({ Path: "Content/Nested/", Color: "Blue" }));
		browser.Events.Emit("reset", "Content/Nested/");
		await flushPromises();
		form.ShowBrowser("content");
		await form.CreateBrowserItem(JSON.stringify({ Kind: "folder", Name: "Bare" }));
		expect(Status(doc)).toBe("Content/Bare/");
		form.ShowBrowser("source");
		await form.CreateBrowserItem(JSON.stringify({ Kind: "csharp-script", Name: "LampScript" }));
		expect(Status(doc)).toBe("Source/LampScript.cs");
		await form.CreateBrowserItem(JSON.stringify({ Kind: "csharp-script", Name: "LampScript" }));
		expect(Status(doc)).toBe("Source/LampScript.cs");
		await form.ColorFolder(JSON.stringify({ Path: "Content/Nested/", Color: "Purple" }));
		expect(Status(doc)).toBe("Choose a folder color.");
		await form.ColorFolder(JSON.stringify({ Path: "Content/../Nope/", Color: "Gold" }));
		expect(Status(doc)).toBe("That path is not allowed.");
		form.UseOutline([{
			Name: "Box",
			Position: [0, 1, 0],
			Rotation: [0, 0.707107, 0, 0.707107],
			Size: [2, 2, 2],
			Color: [1, 0, 0],
			LocalId: "box",
			Pending: [{ Key: "note", Text: "MeshForShape(Lamp)" }],
			Components: [],
		}]);
		form.ShowSceneText();
		expect(doc.Controller<{ Properties: Record<string, string>; }>("CodeSurface").Properties["text"]).toContain("localEntityId: \"box\"");
		expect(doc.Controller<{ Properties: Record<string, string>; }>("CodeSurface").Properties["text"]).toContain("rotation: [0, 0.707107, 0, 0.707107]");
		expect(doc.Controller<{ Properties: Record<string, string>; }>("CodeSurface").Properties["text"]).toContain("note: MeshForShape(Lamp)");
		failSave = true;
		await form.ColorFolder(JSON.stringify({ Path: "Content/Nested/", Color: "Red" }));
		expect(Status(doc)).toBe("The folder colors could not be saved.");
		await form.ResetFolderColor("Content/Nested/");
		expect(Status(doc)).toBe("The folder colors could not be saved.");
		await form.LoadFolders();
		expect(Status(doc)).toBe("The folder list could not be read.");
		app.unmount();
	}, 20000);

	it.each(["replace", "clear", "dispose"] as const)("ignores retired browser mutations after project %s", async (lifetime) => {
		let finishCreate!: (response: Response) => void;
		let finishRename!: (response: Response) => void;
		const create = new Promise<Response>((resolve) => { finishCreate = resolve; });
		const rename = new Promise<Response>((resolve) => { finishRename = resolve; });
		const fetch = vi.fn(async (url: string) => {
			if (url === "/cse-create") return create;
			if (url === "/cse-rename") return rename;
			return new Response(null, { status: 404 });
		});
		vi.stubGlobal("fetch", fetch);
		const { app, form, doc } = await MountContentBrowser();
		try {
			const original = "Content/Shared/";
			const project = "C:/Projects/World.cseproject";
			form.ShowProject("World", [original], [], project);
			const pendingCreate = form.CreateBrowserItem(JSON.stringify({ Kind: "folder", Name: "Late", Folder: "Content/" }));
			const pendingRename = form.RenameBrowserEntry(JSON.stringify({ Path: original, Name: "Renamed" }));
			await Promise.resolve();
			expect(fetch).toHaveBeenCalledWith("/cse-create", expect.objectContaining({ method: "POST" }));
			expect(fetch).toHaveBeenCalledWith("/cse-rename", expect.objectContaining({ method: "POST" }));

			if (lifetime === "replace") form.ShowProject("Replacement", [original], [], project);
			if (lifetime === "clear") form.ClearProject();
			if (lifetime === "dispose") doc.Dispose();
			const browser = doc.Controller<{ Properties: Record<string, string>; }>("BrowserList");
			const snapshot = () => ({
				status: Status(doc),
				content: browser.Properties["content"],
				colors: browser.Properties["colors"],
				renameResult: browser.Properties["renameResult"],
			});
			const expected = snapshot();
			finishCreate(Response.json({ Path: "Content/Late/" }));
			await pendingCreate;
			const afterCreate = snapshot();
			finishRename(lifetime === "clear"
				? Response.json({ Error: "Rename failed." }, { status: 409 })
				: Response.json({ Path: "Content/Renamed/" }));
			await pendingRename;
			expect([afterCreate, snapshot()]).toEqual([expected, expected]);
		} finally {
			finishCreate(new Response(null, { status: 500 }));
			finishRename(new Response(null, { status: 500 }));
			app.unmount();
		}
	});

	it.each(["replace", "clear", "dispose"] as const)("keeps folder metadata within its project after %s", async (lifetime) => {
		const path = "Content/Shared/";
		const oldRow = { Id: "folder-4", Path: path, Color: "Gold" };
		const newRow = { Id: "folder-8", Path: path, Color: "Green" };
		const store = (row: typeof oldRow) => Response.json({ Next: 9, Folders: [row] });
		let finishRead!: (response: Response) => void;
		let finishWrite!: (response: Response) => void;
		const read = new Promise<Response>((resolve) => { finishRead = resolve; });
		const write = new Promise<Response>((resolve) => { finishWrite = resolve; });
		const reads = vi.fn<() => Response | Promise<Response>>().mockImplementationOnce(() => store(oldRow))
			.mockImplementationOnce(() => read).mockImplementationOnce(() => store(newRow));
		const writes = vi.fn(() => write);
		vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
			if (url !== "/cse-folders") return new Response(null, { status: 404 });
			return init?.method === "POST" ? writes() : reads();
		});
		const { app, form, doc } = await MountContentBrowser();
		try {
			const project = "C:/Projects/World.cseproject";
			form.ShowProject("World", [path], [], project);
			const browser = doc.Controller<{ Properties: Record<string, string>; }>("BrowserList");
			const colors = () => JSON.parse(browser.Properties["colors"]!);
			await form.LoadFolders();
			expect(colors()).toEqual([oldRow]);
			const writeFirst = lifetime === "clear";
			const load = () => form.LoadFolders();
			const reset = () => form.ResetFolderColor(path);
			const pending = writeFirst ? [reset(), load()] : [load(), reset()];
			await Promise.resolve();
			expect(reads).toHaveBeenCalledTimes(writeFirst ? 1 : 2);
			expect(writes).toHaveBeenCalledTimes(writeFirst ? 1 : 0);

			if (lifetime === "replace") form.ShowProject("Replacement", [path], [], project);
			if (lifetime === "clear") form.ClearProject();
			if (lifetime === "dispose") doc.Dispose();
			const afterLifetime = colors();
			if (lifetime === "replace") await form.LoadFolders();
			const expected = lifetime === "replace" ? [newRow] : lifetime === "clear" ? [] : [oldRow];
			const status = Status(doc);

			finishRead(lifetime === "dispose" ? Response.json({ Error: "Old read failed." }, { status: 500 }) : store(oldRow));
			finishWrite(Response.json({ Path: ".editor/folders.json" }));
			await Promise.all(pending);
			expect({ afterLifetime, afterSettlement: { colors: colors(), status: Status(doc) } }).toEqual({
				afterLifetime: lifetime === "dispose" ? [oldRow] : [],
				afterSettlement: { colors: expected, status },
			});
			expect(reads).toHaveBeenCalledTimes(lifetime === "replace" ? 3 : writeFirst ? 1 : 2);
			expect(writes).toHaveBeenCalledTimes(writeFirst ? 1 : 0);
		} finally {
			finishRead(new Response(null, { status: 500 }));
			finishWrite(new Response(null, { status: 500 }));
			app.unmount();
		}
	});

	it("preserves an in-flight folder color when the folder is renamed on disk", async () => {
		const temp = realpathSync(tmpdir());
		const root = mkdtempSync(join(temp, "cse-color-rename-"));
		const from = "Content/Art/";
		const to = "Content/Models/";
		let release!: () => void;
		const commitColor = new Promise<void>((resolve) => { release = resolve; });
		try {
			mkdirSync(join(root, from), { recursive: true });
			const fetch = vi.fn(async (url: string, init?: RequestInit) => {
				if (url === "/cse-folders") {
					if (init?.method === "POST") {
						await commitColor;
						const result = WriteFolderStore(root, JSON.parse(String(init.body)));
						return Response.json(result, { status: "Error" in result ? 500 : 200 });
					}
					const result = ReadFolderStore(root);
					return "Store" in result ? Response.json(result.Store) : Response.json(result, { status: 500 });
				}
				if (url === "/cse-rename") {
					const request = JSON.parse(String(init?.body)) as { Path: string; Name: string; };
					const result = RenameProjectEntry(root, request.Path, request.Name);
					return Response.json(result, { status: "Error" in result ? 500 : 200 });
				}
				return new Response(null, { status: 404 });
			});
			vi.stubGlobal("fetch", fetch);
			const { app, form, doc } = await MountContentBrowser();
			try {
				form.ShowProject("World", [from], [], join(root, "World.cseproject"));
				await form.LoadFolders();
				const color = form.ColorFolder(JSON.stringify({ Path: from, Color: "Gold" }));
				await Promise.resolve();
				const saveStarted = fetch.mock.calls.some(([url, init]) => url === "/cse-folders" && init?.method === "POST");
				const rename = form.RenameBrowserEntry(JSON.stringify({ Path: from, Name: "Models" }));
				const renameStartedBeforeSave = fetch.mock.calls.some(([url]) => url === "/cse-rename");
				release();
				await Promise.all([color, rename]);

				const row = { Id: "folder-1", Path: to, Color: "Gold" };
				const browser = doc.Controller<{ Properties: Record<string, string>; }>("BrowserList");
				expect({
					saveStarted,
					renameStartedBeforeSave,
					store: ReadFolderStore(root),
					colors: JSON.parse(browser.Properties["colors"]!),
					content: JSON.parse(browser.Properties["content"]!),
					moved: existsSync(join(root, to)) && !existsSync(join(root, from)),
				}).toEqual({
					saveStarted: true,
					renameStartedBeforeSave: false,
					store: { Store: { Next: 2, Folders: [row] } },
					colors: [row],
					content: [to],
					moved: true,
				});
			} finally { app.unmount(); }
		} finally {
			release();
			const resolved = realpathSync(root);
			if (resolved !== root) throw new Error("Temporary fixture path changed.");
			rmSync(resolved, { recursive: true, force: true });
		}
	});

	it("rechecks open source files when a queued folder rename starts", async () => {
		const folder = "Source/Actors/";
		const renamed = "Source/Characters/";
		const inside = folder + "Mover.ts";
		const outside = "Source/Outside.ts";
		let finishSave!: (response: Response) => void;
		const save = new Promise<Response>((resolve) => { finishSave = resolve; });
		const rename = vi.fn(async () => Response.json({ Path: renamed }));
		const fetch = vi.fn(async (url: string, init?: RequestInit) => {
			if (url === "/cse-folders" && init?.method === "POST") return save;
			if (url.startsWith("/cse-text")) return new Response("export const value = 1;");
			if (url === "/cse-rename") return rename();
			return new Response(null, { status: 404 });
		});
		vi.stubGlobal("fetch", fetch);
		const { app, form, doc } = await MountContentBrowser();
		try {
			form.ShowProject("World", [], [folder, inside, outside], "C:/Projects/World.cseproject");
			const color = form.ColorFolder(JSON.stringify({ Path: folder, Color: "Gold" }));
			await Promise.resolve();
			expect(fetch).toHaveBeenCalledWith("/cse-folders", expect.objectContaining({ method: "POST" }));
			const request = JSON.stringify({ Path: folder, Name: "Characters" });
			const pending = form.RenameBrowserEntry(request);
			await form.OpenPath(inside);
			expect(rename).not.toHaveBeenCalled();
			expect(doc.Controller<{ Properties: Record<string, string>; }>("CodeSurface").Properties["path"]).toBe(inside);
			finishSave(Response.json({ Path: ".editor/folders.json" }));
			await Promise.all([color, pending]);

			const browser = doc.Controller<{ Properties: Record<string, string>; }>("BrowserList");
			const result = () => JSON.parse(browser.Properties["renameResult"]!);
			expect(rename).not.toHaveBeenCalled();
			expect(result()).toEqual({ From: folder, Error: "Close the open document before renaming it.", Revision: 1 });
			expect(Status(doc)).toBe("Close the open document before renaming it.");
			expect(JSON.parse(browser.Properties["source"]!)).toEqual([folder, inside, outside]);

			await form.OpenPath(outside);
			await form.RenameBrowserEntry(request);
			expect(rename).toHaveBeenCalledOnce();
			expect(result()).toEqual({ From: folder, Path: renamed, Revision: 2 });
			expect(JSON.parse(browser.Properties["source"]!)).toEqual([renamed, renamed + "Mover.ts", outside]);
			expect(JSON.parse(browser.Properties["colors"]!)).toEqual([{ Id: "folder-1", Path: renamed, Color: "Gold" }]);
		} finally {
			finishSave(new Response(null, { status: 500 }));
			app.unmount();
		}
	});

	it.each(["current", "replacement"] as const)("keeps newly created folder metadata within the %s project", async (lifetime) => {
		const from = "Content/Art/";
		const created = "Content/Models/";
		const original = { Id: "folder-3", Path: from, Color: "Gold" };
		let finishSave!: (response: Response) => void;
		const save = new Promise<Response>((resolve) => { finishSave = resolve; });
		const fetch = vi.fn(async (url: string, init?: RequestInit) => {
			if (url === "/cse-folders") {
				return init?.method === "POST" ? save : Response.json({ Next: 4, Folders: [original] });
			}
			if (url === "/cse-create") return Response.json({ Path: created });
			return new Response(null, { status: 404 });
		});
		vi.stubGlobal("fetch", fetch);
		const { app, form, doc } = await MountContentBrowser();
		try {
			form.ShowProject("World", [from], [], "C:/Projects/World.cseproject");
			await form.LoadFolders();
			const color = form.ColorFolder(JSON.stringify({ Path: from, Color: "Blue" }));
			await Promise.resolve();
			const create = form.CreateBrowserItem(JSON.stringify({ Kind: "folder", Name: "Models", Folder: "Content/" }));
			await flushPromises();
			const requests = fetch.mock.calls.map(([url, init]) => [url, init?.method ?? "GET"]);
			if (lifetime === "replacement") form.ShowProject("Replacement", [from], [], "C:/Projects/World.cseproject");
			finishSave(Response.json({ Error: "Folder color write failed." }, { status: 500 }));
			await Promise.all([color, create]);
			const browser = doc.Controller<{ Properties: Record<string, string>; }>("BrowserList");
			expect(requests).toEqual([["/cse-folders", "GET"], ["/cse-folders", "POST"], ["/cse-create", "POST"]]);
			expect(JSON.parse(browser.Properties["content"]!)).toEqual(lifetime === "replacement" ? [from] : [from, created]);
			expect(JSON.parse(browser.Properties["colors"]!)).toEqual(lifetime === "replacement" ? [] : [
				original,
				{ Id: "folder-4", Path: created, Color: "" },
			]);
			expect(Status(doc)).toBe(lifetime === "replacement" ? "Replacement" : created);
		} finally {
			finishSave(new Response(null, { status: 500 }));
			app.unmount();
		}
	});
});

it("selects a folder on click and navigates only on activation", async () => {
	const browser = mount(BrowserList, { props: {
		mode: "content", content: '["Content/Maps/Level.csemap"]', source: "[]", colors: "[]",
	} });
	try {
		const tile = browser.get('.editor-browser__items [data-browser-path="Content/Maps/"]');
		await tile.trigger("click");
		expect(tile.attributes("aria-pressed")).toBe("true");
		expect(browser.find('.editor-browser__items [data-browser-path="Content/Maps/Level.csemap"]').exists()).toBe(false);
		const folder = browser.get('.editor-browser__node[data-browser-path="Content/Maps/"]');
		await folder.trigger("click");
		expect(folder.attributes("aria-current")).toBeUndefined();
		await folder.trigger("dblclick");
		expect(folder.attributes("aria-current")).toBe("location");
		expect(browser.find('.editor-browser__items [data-browser-path="Content/Maps/Level.csemap"]').exists()).toBe(true);
	} finally {
		browser.unmount();
	}
});
