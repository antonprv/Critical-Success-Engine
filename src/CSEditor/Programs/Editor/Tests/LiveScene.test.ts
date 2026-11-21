// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { flushPromises } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonValue, StorageBackend } from "@cse/core/Engine/Storage/SettingsStorage";
import { Application, BrowserNative, StartProgram } from "@cse/program";
import type { UiManifest } from "@cse/ui";
import CodeHost from "../UIComponents/CodeHost.vue";
import CodeSurface from "../UIComponents/CodeSurface.vue";
import DesignerHost from "../UIComponents/DesignerHost.vue";
import GraphList from "../UIComponents/GraphList.vue";
import InspectorPane from "../UIComponents/InspectorPane.vue";
import BrowserList from "../UIComponents/BrowserList.vue";
import DesignPreview from "../UIComponents/DesignPreview.vue";
import PluginSurface from "../UIComponents/PluginSurface.vue";
import SceneMap from "../UIComponents/SceneMap.vue";
import ViewportHost from "../UIComponents/ViewportHost.vue";
import GameHost from "../UIComponents/GameHost.vue";
import PreferencesTabs from "../UIComponents/PreferencesTabs.vue";
import InputMapsPanel from "../UIComponents/InputMapsPanel.vue";
import ProjectPluginsPanel from "../UIComponents/ProjectPluginsPanel.vue";
import { EditorForm } from "../Source/EditorForm";
import type { SceneFile } from "../../../Modules/SceneEdit/Source/SceneDocument";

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

async function Open() {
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
			"PreferencesTabs.vue": { default: PreferencesTabs },
			"InputMapsPanel.vue": { default: InputMapsPanel },
			"ProjectPluginsPanel.vue": { default: ProjectPluginsPanel },
		},
		Main: async () => { await Application.Run(Probe, "EditorShell"); },
	});
	await flushPromises();
	return { form: Probe.Last, doc: Application.Host.Manager.Get("EditorShell")!, unmount: () => app.unmount() };
}

const source = `export const scene = { id: "axes", entities: [
	Ent("Lamp", [], { position: [0, 1, 0], localEntityId: "lamp" }),
	Ent("Box", [], { position: [1, 0, 0] }),
] };`;

const file: SceneFile = {
	Path: "Source/Scenes/Axes.ts",
	Text: source,
	Entities: [
		{ Name: "Lamp", Components: [], Position: [0, 1, 0], LocalId: "lamp" },
		{ Name: "Box", Components: [], Position: [1, 0, 0] },
	],
};

function wait(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("live scene poses", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("asks GameHost for a snapshot and applies it only for the current scene order", async () => {
		vi.stubGlobal("cse", { projects: { PrepareGamePreview: vi.fn(async () => "http://127.0.0.1:1234/") } });
		const first = await Open();
		try {
			first.form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject");
			first.form.LoadSceneFile(file);
			await first.form.Play();
			const host = first.doc.Controller<{ Properties: Record<string, unknown>; Events: { Emit(name: string, value?: unknown): void; }; }>("GameHost");
			const viewport = first.doc.Controller<{ Properties: Record<string, string>; Events: { Emit(name: string, value?: unknown): void; }; }>("ViewportHost");
			host.Events.Emit("previewReady");
			const pose = (id: number, snapshot: unknown) => host.Events.Emit("previewPoses", { id, snapshot });
			const request = () => host.Properties["poseRequest"] as { id: number } | null;
			const live = () => JSON.parse(viewport.Properties["livePoses"] ?? "[]") as { hideMissing?: boolean; poses?: { Name: string; Position: number[]; }[]; };
			const firstId = request()!.id;
			const good = {
				sceneId: "axes",
				entities: [
					{ sourceIndex: 0, localEntityId: "lamp", pose: [2, 4, 3, 0, 0, 0, 1] },
					{ sourceIndex: 1, pose: [0, 0, 1, 0, 0, 0, 1] },
				],
			};
			pose(firstId, good);
			expect(live()).toEqual({ hideMissing: true, poses: [
				{ Name: "Lamp", Position: [2, 3, -4], Rotation: [0, 0, 0, 1] },
				{ Name: "Box", Position: [0, 1, 0], Rotation: [0, 0, 0, 1] },
			] });
			await wait(200);
			const held = request()!.id;
			pose(held, null);
			expect(live().poses?.[0]?.Position).toEqual([2, 3, -4]);
			await wait(200);
			pose(request()!.id, { ...good, sceneId: "other" });
			expect(live()).toEqual([]);
			await wait(200);
			pose(request()!.id, {
				sceneId: "axes",
				entities: [{ sourceIndex: 0, localEntityId: "other", pose: [0, 0, 0, 0, 0, 0, 1] }],
			});
			expect(live()).toEqual([]);
			await wait(200);
			pose(request()!.id, {
				sceneId: "axes",
				entities: [{ sourceIndex: 1, pose: [5, 6, 7, 0, 0, 0, 1] }],
			});
			expect(live()).toEqual({ hideMissing: true, poses: [{ Name: "Box", Position: [5, 7, -6], Rotation: [0, 0, 0, 1] }] });
			const before = viewport.Properties["marks"];
			viewport.Events.Emit("transform", JSON.stringify({ Name: "Box", Position: [9, 9, 9] }));
			expect(viewport.Properties["marks"]).toBe(before);
			await wait(200);
			pose(request()!.id, { sceneId: "axes", entities: [] });
			expect(live()).toEqual({ hideMissing: true, poses: [] });
			viewport.Events.Emit("transform", JSON.stringify({ Name: "Lamp", Position: [9, 9, 9] }));
			expect(viewport.Properties["marks"]).toBe(before);
			first.form.Stop();
			expect(live()).toEqual([]);
			expect(request()).toBeNull();
		} finally { first.unmount(); }
	});
});
