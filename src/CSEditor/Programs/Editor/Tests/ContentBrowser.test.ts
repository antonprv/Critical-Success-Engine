// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { flushPromises } from "@vue/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import type { JsonValue, StorageBackend } from "@cse/core/Engine/Storage/SettingsStorage";
import { Application, BrowserNative, StartProgram } from "@cse/program";
import type { StatusBarController, UiDocument, UiManifest } from "@cse/ui";
import { CreateDraft } from "../../../Modules/ContentBrowser/Source/Factories";
import { FolderIndex } from "../../../Modules/ContentBrowser/Source/Folders";
import { DiagnoseImport } from "../../../Modules/ContentBrowser/Source/ImportDiagnostics";
import { ClassifyEntry } from "../../../Modules/ContentBrowser/Source/Providers";
import CodeSurface from "../UIComponents/CodeSurface.vue";
import GraphList from "../UIComponents/GraphList.vue";
import InspectorPane from "../UIComponents/InspectorPane.vue";
import BrowserList from "../UIComponents/BrowserList.vue";
import DesignPreview from "../UIComponents/DesignPreview.vue";
import PluginSurface from "../UIComponents/PluginSurface.vue";
import SceneMap from "../UIComponents/SceneMap.vue";
import ViewportHost from "../UIComponents/ViewportHost.vue";
import { EditorForm } from "../Source/EditorForm";

describe("content browser templates", () => {
	it("classifies roots, keeps folder ids, and refuses import", () => {
		expect(ClassifyEntry("Source/Scripts/Lamp.ts")).toMatchObject({ Root: "source", ReadOnly: false });
		expect(ClassifyEntry("Content/UI/Menu.ui.json")).toMatchObject({ Root: "content", ReadOnly: false });
		expect(ClassifyEntry("Library/Engine/Widget.ui.json")).toMatchObject({ Root: "library", ReadOnly: true });
		expect(ClassifyEntry("../Secret")).toEqual({ Error: "That path is not allowed." });
		expect(ClassifyEntry("readme.md")).toEqual({ Error: "That path is not in Source, Content, or a library." });

		const folders = new FolderIndex();
		const first = folders.Set("Content/UI/", "#C4A35A");
		expect("Id" in first && first.Id).toBe("folder-1");
		folders.Set("Content/UI/", "#888888");
		expect(folders.Color("Content/UI/")).toBe("#888888");
		expect(folders.Rows()[0]?.Id).toBe("folder-1");
		expect(folders.Move("Content/UI/", "Content/Menus/")).toBe(true);
		expect(folders.Color("Content/Menus/")).toBe("#888888");
		expect(folders.Move("Content/Menus/", "Content/Menus/")).toBe(false);
		expect(folders.Copy("Content/Menus/", "../Other")).toEqual({ Error: "That path is not allowed." });
		const copy = folders.Copy("Content/Menus/", "Content/Copied/");
		expect("Id" in copy && copy.Id).toBe("folder-2");
		expect(folders.Reset("Content/Menus/")).toBe(true);
		expect(folders.Color("Content/Menus/")).toBe("");
		expect(folders.Rows().find((row) => row.Path === "Content/Menus/")?.Id).toBe("folder-1");
		expect(folders.Reset("Missing")).toBe(false);
		expect(folders.Move("Missing", "Content/Other/")).toBe(false);
		expect(folders.Copy("Missing", "Content/Other/")).toEqual({ Error: "That folder has no color." });
		expect(folders.Set("../Nope", "#fff")).toEqual({ Error: "That path is not allowed." });

		const contract = CreateDraft("contract", "Round", "source");
		expect("Path" in contract && contract.Path).toBe("Source/Contracts/Round.contract");
		expect("Text" in contract && contract.Text).toContain("contract IRound");
		expect(CreateDraft("ui-document", "Hud", "content")).toMatchObject({ Path: "Content/UI/Hud.ui.json" });
		expect(CreateDraft("csharp-component", "Lamp", "source")).toMatchObject({ Path: "Source/Scripts/Lamp.cs" });
		expect(CreateDraft("js-component", "Lamp", "source")).toMatchObject({ Text: expect.stringContaining("build adapter") });
		expect(CreateDraft("animation", "Walk", "content")).toMatchObject({ Path: "Content/Animation/Walk.json" });
		expect(CreateDraft("world", "Town", "content")).toMatchObject({ Path: "Content/Worlds/Town.json" });
		expect(CreateDraft("audio", "Click", "content")).toMatchObject({ Path: "Content/Audio/Click.json" });
		expect(CreateDraft("vfx", "Spark", "content")).toMatchObject({ Path: "Content/VFX/Spark.json" });
		expect(CreateDraft("settings", "Graphics", "content")).toMatchObject({ Path: "Content/Settings/Graphics.json" });
		expect(CreateDraft("cstables", "Names", "source")).toMatchObject({ Path: "Source/Resources/Names.cstables" });
		expect(CreateDraft("data-asset", "Rules", "content")).toMatchObject({ Path: "Content/Data/Rules.csedata" });
		expect(CreateDraft("folder", "Props", "content")).toMatchObject({ Path: "Content/Props/", Text: "" });
		expect(CreateDraft("contract", "Round", "content")).toEqual({ Error: "Create that item under Source." });
		expect(CreateDraft("ui-document", "Hud", "source")).toEqual({ Error: "Create that item under Content." });
		expect(CreateDraft("contract", "Round", "library")).toEqual({ Error: "A library is read-only. Copy the item into the project first." });
		expect(CreateDraft("contract", "1Bad", "source")).toEqual({ Error: "Use a name that starts with a letter." });
		expect(CreateDraft("mesh", "Lamp", "content")).toEqual({ Error: "That item type is not available." });

		expect(DiagnoseImport("")).toEqual({ Ok: false, Diagnostic: "Choose a file to import." });
		expect(DiagnoseImport("../a.fbx").Ok).toBe(false);
		expect(DiagnoseImport("Hero.tex").Diagnostic).toContain("TEX dialect is unknown");
		expect(DiagnoseImport("Hero.FBX").Diagnostic).toContain("No runtime importer");
		expect(DiagnoseImport("Hero.obj").Diagnostic).toContain("No runtime importer");
		expect(DiagnoseImport("Hero.glb").Diagnostic).toContain("No runtime importer");
		expect(DiagnoseImport("Hero.gltf").Diagnostic).toContain("No runtime importer");
		expect(DiagnoseImport("Hero.png").Diagnostic).toContain("No runtime importer");
		expect(DiagnoseImport("Hero.jpg").Diagnostic).toContain("No runtime importer");
		expect(DiagnoseImport("Hero.jpeg").Diagnostic).toContain("No runtime importer");
		expect(DiagnoseImport("Hero.dds").Diagnostic).toContain("No runtime importer");
		expect(DiagnoseImport("Hero.tga").Diagnostic).toContain("No runtime importer");
		expect(DiagnoseImport("notes.txt").Diagnostic).toBe("That file is not an import type.");
	});
});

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

const Status = (doc: UiDocument) => doc.Controller<StatusBarController>("Status").Panels[0]!.Text;

describe("content browser commands", () => {
	afterEach(() => {
		document.body.replaceChildren();
	});

	it("creates a template, keeps a folder color, and does not convert an import", async () => {
		const mount = document.createElement("div");
		document.body.append(mount);
		const app = await StartProgram(mount, {
			Name: "Editor", Manifest, Documents, Native: new BrowserNative(), Storage: new KeepingBackend({}),
			Components: {
				"CodeSurface.vue": { default: CodeSurface },
				"GraphList.vue": { default: GraphList },
				"InspectorPane.vue": { default: InspectorPane },
				"BrowserList.vue": { default: BrowserList },
				"DesignPreview.vue": { default: DesignPreview },
				"PluginSurface.vue": { default: PluginSurface },
				"SceneMap.vue": { default: SceneMap },
				"ViewportHost.vue": { default: ViewportHost },
			},
			Main: async () => { await Application.Run(Probe, "EditorShell"); },
		});
		await flushPromises();
		const form = Probe.Last;
		const doc = Application.Host.Manager.Get("EditorShell")!;
		form.CreateBrowserItem("{");
		expect(Status(doc)).toBe("That item could not be created.");
		form.CreateBrowserItem(JSON.stringify({ Kind: "contract", Name: "1Bad" }));
		expect(Status(doc)).toBe("Use a name that starts with a letter.");
		form.CreateBrowserItem(JSON.stringify({ Kind: "contract", Name: "Round" }));
		expect(Status(doc)).toBe("Create that item under Source.");
		form.ShowBrowser("source");
		form.CreateBrowserItem(JSON.stringify({ Kind: "contract", Name: "Round" }));
		expect(Status(doc)).toBe("Source/Contracts/Round.contract");
		form.CreateBrowserItem(JSON.stringify({ Kind: "contract", Name: "Round" }));
		expect(Status(doc)).toBe("That name is already in the project.");
		form.CreateBrowserItem(JSON.stringify({ Kind: "folder", Name: "Props" }));
		expect(Status(doc)).toBe("Source/Props/");
		form.ShowBrowser("content");
		form.CreateBrowserItem(JSON.stringify({ Kind: "ui-document", Name: "Hud" }));
		expect(Status(doc)).toBe("Content/UI/Hud.ui.json");
		await form.OpenPath("Source/Contracts/Round.contract");
		expect(doc.Controller<{ Properties: Record<string, string>; }>("CodeSurface").Properties["text"]).toContain("contract IRound");
		await form.OpenPath("Content/UI/Hud.ui.json");
		expect(Status(doc)).toBe("Hud");
		form.ImportBrowserItem("");
		expect(Status(doc)).toBe("Choose a file to import.");
		form.ImportBrowserItem("Hero.tex");
		expect(Status(doc)).toContain("TEX dialect is unknown");
		form.ImportBrowserItem("Hero.glb");
		expect(Status(doc)).toContain("No runtime importer");
		form.ImportBrowserItem("notes.txt");
		expect(Status(doc)).toBe("That file is not an import type.");
		form.ColorFolder("{");
		expect(Status(doc)).toBe("Select a folder first.");
		form.ColorFolder(JSON.stringify({ Path: "", Color: "#C4A35A" }));
		expect(Status(doc)).toBe("Select a folder first.");
		form.ColorFolder(JSON.stringify({ Path: "../Secret", Color: "#C4A35A" }));
		expect(Status(doc)).toBe("That path is not allowed.");
		form.ColorFolder(JSON.stringify({ Path: "Source/Props/", Color: "#C4A35A" }));
		expect(Status(doc)).toBe("Source/Props/");
		expect(doc.Controller<{ Properties: Record<string, string>; }>("BrowserList").Properties["colors"]).toContain("folder-1");
		form.ResetFolderColor("");
		expect(Status(doc)).toBe("Select a folder first.");
		form.ResetFolderColor("Source/Props/");
		expect(Status(doc)).toBe("Color reset");
		app.unmount();
	}, 20000);
});
