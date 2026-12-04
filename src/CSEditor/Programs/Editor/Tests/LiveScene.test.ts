// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { flushPromises } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FJsonValue, IStorageBackend } from "@cse/core/Engine/Storage/SettingsStorage";
import { Application, BrowserNative, StartProgram } from "@cse/program";
import type { MenuController, StatusBarController, UiManifest } from "@cse/ui";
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
import type { FViewportMark } from "../../../Modules/SceneEdit/Source/EditorViewport";
import { ApplyLiveMarks, type FLiveViewportPose } from "../../../Modules/SceneEdit/Source/LivePoses";
import type { FSceneFile } from "../../../Modules/SceneEdit/Source/SceneDocument";
import { ReadMapSceneSource } from "../../../Modules/SceneEdit/Source/MapSceneSource";

const Content = join(import.meta.dirname, "../Content/UI");
const Manifest = JSON.parse(readFileSync(join(Content, "Ui.manifest.json"), "utf8")) as UiManifest;
const Documents = Object.fromEntries(Manifest.Documents.map((entry) => [entry.Path, readFileSync(join(Content, entry.Path), "utf8")]));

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

const source = JSON.stringify({
	version: 1, id: "axes", name: "Axes", description: "",
	entities: [
		{ name: "Lamp", localEntityId: "lamp", position: [0, 1, 0], components: [] },
		{ name: "Box", localEntityId: "box", position: [1, 0, 0], components: [] },
	],
});

const file: FSceneFile = {
	Path: "Content/Maps/Axes.csemap",
	Text: source,
	Entities: [
		{ Name: "Lamp", Components: [], Position: [0, 1, 0], LocalId: "lamp" },
		{ Name: "Box", Components: [], Position: [1, 0, 0], LocalId: "box" },
	],
};

function wait(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function ListedNames(): string[] {
	return [...document.querySelectorAll("[data-graph-list] .editor-graph__item")]
		.map((node) => node.textContent ?? "")
		.filter((name) => name !== "Scene root");
}

describe("live scene poses", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("clears the shared editor selection when the scene root is selected", async () => {
		const first = await Open();
		try {
			first.form.LoadSceneFile(file);
			await flushPromises();
			const widgets = (name: string) => first.doc.Controller<{ Properties: Record<string, string> }>(name).Properties;
			const graph = first.doc.Controller<{
				Events: { Emit(event: string, value: string): void };
			}>("GraphList");
			const row = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("[data-graph-list] .editor-graph__item")]
				.find((button) => button.textContent === name)!;
			const menu = first.doc.Controller<MenuController>("Menu");
			const status = () => first.doc.Controller<StatusBarController>("Status").Panels[0]!.Text;
			const selection = () => ["GraphList", "SceneMap", "ViewportHost"].map((widget) => widgets(widget)["selected"]);
			const hierarchy = widgets("GraphList")["hierarchy"];
			row("Box").click();
			await flushPromises();
			expect(selection()).toEqual(["Box", "Box", "Box"]);
			expect(JSON.parse(widgets("InspectorPane")["rows"]!)).not.toEqual([]);
			expect(menu.Find("delete-entity")?.Disabled).toBe(false);

			graph.Events.Emit("select", "Missing");
			expect(selection()).toEqual(["Box", "Box", "Box"]);
			expect(status()).toBe("Box");

			row("Scene root").click();
			await flushPromises();
			expect(selection()).toEqual(["", "", ""]);
			expect(JSON.parse(widgets("InspectorPane")["rows"]!)).toEqual([]);
			expect(row("Box").getAttribute("aria-pressed")).toBe("false");
			expect(status()).toBe("Selection cleared");
			expect(menu.Find("delete-entity")?.Disabled).toBe(true);
			expect(menu.Find("undo")?.Disabled).toBe(true);
			expect(widgets("GraphList")["hierarchy"]).toBe(hierarchy);
		} finally { first.unmount(); }
	});

	it("keeps graph hierarchy edits in scene history and blocks detaching while live poses are shown", async () => {
		vi.stubGlobal("cse", { projects: {
			PrepareGamePreview: vi.fn(async () => "http://127.0.0.1:1234/"),
			ReadGameModuleReadiness: async () => ({ server: 1, status: { state: "ready" as const } }),
		} });
		const first = await Open();
		try {
			first.form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject");
			first.form.LoadSceneFile(file);
			await flushPromises();
			const graph = first.doc.Controller<{ Properties: Record<string, string>; Events: { Emit(name: string): void; }; }>("GraphList");
			const viewport = first.doc.Controller<{ Properties: Record<string, string>; }>("ViewportHost");
			const parent = (name = "Box") => (JSON.parse(graph.Properties["hierarchy"]!) as { Name: string; Parent?: string; }[]).find((row) => row.Name === name)?.Parent;
			const boxMark = () => (JSON.parse(viewport.Properties["marks"]!) as FViewportMark[]).find((row) => row.Name === "Box")!;
			const position = () => { const { X, Y, Z } = boxMark(); return [X, Y, Z]; };
			const item = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("[data-graph-list] .editor-graph__item")]
				.find((button) => button.textContent === name)!;
			const drop = (name: string, onto: string) => {
				const event = new Event("drop", { bubbles: true, cancelable: true });
				Object.defineProperty(event, "dataTransfer", { value: { getData: (kind: string) => kind === "application/x-cse-entity" ? name : "" } });
				item(onto).dispatchEvent(event);
			};
			const unparent = async () => {
				item("Box").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
				await flushPromises();
				const command = [...document.querySelectorAll<HTMLButtonElement>('.editor-scene-menu [role="menuitem"]')]
					.find((button) => button.textContent === "Move to scene root");
				expect(command).toBeDefined();
				command!.click();
				await flushPromises();
			};
			const original = position();
			drop("Box", "Lamp");
			await flushPromises();
			expect(parent()).toBe("Lamp");
			expect(position()).toEqual(original);
			expect(item("Box").dataset["depth"]).toBe("1");
			drop("Lamp", "Box");
			expect(parent()).toBe("Lamp");
			expect(parent("Lamp")).toBeUndefined();

			await first.form.Play();
			const host = first.doc.Controller<{
				Properties: { poseRequest: { id: number; }; };
				Events: { Emit(name: string, value?: unknown): void; };
			}>("GameHost");
			host.Events.Emit("previewReady");
			host.Events.Emit("previewPoses", { id: host.Properties.poseRequest.id, snapshot: {
				sceneId: "axes", entities: [
					{ sourceIndex: 0, localEntityId: "lamp", pose: [0, 0, 0, 0, 0, 0, 1] },
					{ sourceIndex: 1, localEntityId: "box", pose: [1, 0, 0, 0, 0, 0, 1] },
				],
			} });
			await flushPromises();
			expect(viewport.Properties["livePoses"]).toContain('"hideMissing":true');
			await unparent();
			expect(parent()).toBe("Lamp");

			first.form.Stop();
			await flushPromises();
			await unparent();
			expect(parent()).toBeUndefined();
			expect(position()).toEqual(original);
			expect(item("Box").dataset["depth"]).toBe("0");
			graph.Events.Emit("undo");
			expect(parent()).toBe("Lamp");
			expect(position()).toEqual(original);
			graph.Events.Emit("redo");
			expect(parent()).toBeUndefined();
			expect(position()).toEqual(original);
		} finally { first.form.Stop(); first.unmount(); }
	});

	it("asks GameHost for a snapshot and applies it only for the current scene order", async () => {
		vi.stubGlobal("cse", { projects: {
			PrepareGamePreview: vi.fn(async () => "http://127.0.0.1:1234/"),
			ReadGameModuleReadiness: async () => ({ server: 1, status: { state: "ready" as const } }),
		} });
		const first = await Open();
		try {
			first.form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject");
			first.form.LoadSceneFile(file);
			await first.form.Play();
			const host = first.doc.Controller<{ Properties: Record<string, unknown>; Events: { Emit(name: string, value?: unknown): void; }; }>("GameHost");
			const viewport = first.doc.Controller<{ Properties: Record<string, string>; Events: { Emit(name: string, value?: unknown): void; }; }>("ViewportHost");
			const map = first.doc.Controller<{ Properties: Record<string, string>; Events: { Emit(name: string, value?: unknown): void; }; }>("SceneMap");
			const graph = first.doc.Controller<{ Properties: Record<string, string>; Events: { Emit(name: string, value?: unknown): void; }; }>("GraphList");
			host.Events.Emit("previewReady");
			const pose = (id: number, snapshot: unknown) => host.Events.Emit("previewPoses", { id, snapshot });
			const request = () => host.Properties["poseRequest"] as { id: number } | null;
			const live = () => JSON.parse(viewport.Properties["livePoses"] ?? "[]") as { hideMissing?: boolean; poses?: { Name: string; Position: number[]; }[]; };
			const sameMap = () => expect(map.Properties["livePoses"]).toBe(viewport.Properties["livePoses"]);
			const firstId = request()!.id;
			const good = {
				sceneId: "axes",
				entities: [
					{ sourceIndex: 0, localEntityId: "lamp", pose: [2, 4, 3, 0, 0, 0, 1] },
					{ sourceIndex: 1, localEntityId: "box", pose: [0, 0, 1, 0, 0, 0, 1] },
				],
			};
			pose(firstId, good);
			expect(live()).toEqual({ hideMissing: true, poses: [
				{ Name: "Lamp", Position: [2, 3, -4], Rotation: [0, 0, 0, 1] },
				{ Name: "Box", Position: [0, 1, 0], Rotation: [0, 0, 0, 1] },
			] });
			sameMap();
			expect(JSON.parse(graph.Properties["livePoses"] ?? "[]")).toEqual({ hideMissing: true, poses: [{ Name: "Lamp" }, { Name: "Box" }] });
			await flushPromises();
			expect(ListedNames()).toEqual(["Lamp", "Box"]);
			const heldMarks = viewport.Properties["marks"];
			map.Events.Emit("move", JSON.stringify({ Name: "Lamp", X: 9, Y: 9 }));
			map.Events.Emit("nudge", JSON.stringify({ Axis: "x", Delta: 1 }));
			expect(viewport.Properties["marks"]).toBe(heldMarks);
			expect(map.Properties["marks"]).toBe(heldMarks);
			await wait(200);
			const held = request()!.id;
			pose(held, null);
			expect(live().poses?.[0]?.Position).toEqual([2, 3, -4]);
			sameMap();
			await wait(200);
			pose(request()!.id, { ...good, sceneId: "other" });
			expect(live()).toEqual([]);
			expect(map.Properties["livePoses"]).toBe("[]");
			await wait(200);
			pose(request()!.id, {
				sceneId: "axes",
				entities: [{ sourceIndex: 0, localEntityId: "other", pose: [0, 0, 0, 0, 0, 0, 1] }],
			});
			expect(live()).toEqual([]);
			await wait(200);
			pose(request()!.id, {
				sceneId: "axes",
				entities: [{ sourceIndex: 1, localEntityId: "box", pose: [5, 6, 7, 0, 0, 0, 1] }],
			});
			expect(live()).toEqual({ hideMissing: true, poses: [{ Name: "Box", Position: [5, 7, -6], Rotation: [0, 0, 0, 1] }] });
			expect(JSON.parse(graph.Properties["livePoses"] ?? "[]")).toEqual({ hideMissing: true, poses: [{ Name: "Box" }] });
			expect(JSON.parse(graph.Properties["names"] ?? "[]")).toEqual(["Lamp", "Box"]);
			await flushPromises();
			expect(ListedNames()).toEqual(["Box"]);
			const namesHeld = graph.Properties["names"];
			const hierarchyHeld = graph.Properties["hierarchy"];
			graph.Events.Emit("reparent", JSON.stringify({ Name: "Box", Parent: "Lamp" }));
			expect(graph.Properties["names"]).toBe(namesHeld);
			expect(graph.Properties["hierarchy"]).toBe(hierarchyHeld);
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
			expect(map.Properties["livePoses"]).toBe("[]");
			expect(graph.Properties["livePoses"]).toBe("[]");
			await flushPromises();
			expect(ListedNames()).toEqual(["Lamp", "Box"]);
			expect(request()).toBeNull();
		} finally { first.unmount(); }
	});

	it("overlays the packaged bouncing-ball snapshot while that scene file is open", async () => {
		const text = readFileSync(join(import.meta.dirname, "../../../../Templates/Blank/Content/Maps/BouncingBall.csemap"), "utf8");
		const read = ReadMapSceneSource(text);
		if ("Error" in read) throw new Error(read.Error);
		expect(JSON.parse(text).id).toBe("bouncing-ball");
		expect(read.Entities.map((entity) => entity.Name)).toEqual(["Ground", "Ball", "Camera", "Hints"]);
		vi.stubGlobal("cse", { projects: {
			PrepareGamePreview: vi.fn(async () => "http://127.0.0.1:1234/"),
			ReadGameModuleReadiness: async () => ({ server: 1, status: { state: "ready" as const } }),
		} });
		const first = await Open();
		try {
			first.form.ShowProject("Blank", [], [], "C:/Blank/Blank.cseproject");
			const file: FSceneFile = { Path: "Content/Maps/BouncingBall.csemap", Text: text, Entities: read.Entities };
			first.form.LoadSceneFile(file);
			await first.form.Play();
			const host = first.doc.Controller<{ Properties: Record<string, unknown>; Events: { Emit(name: string, value?: unknown): void; }; }>("GameHost");
			const viewport = first.doc.Controller<{ Properties: Record<string, string>; Events: { Emit(name: string, value?: unknown): void; }; }>("ViewportHost");
			const map = first.doc.Controller<{ Properties: Record<string, string>; Events: { Emit(name: string, value?: unknown): void; }; }>("SceneMap");
			const graph = first.doc.Controller<{ Properties: Record<string, string>; Events: { Emit(name: string, value?: unknown): void; }; }>("GraphList");
			const savedNames = graph.Properties["names"];
			const savedHierarchy = graph.Properties["hierarchy"];
			host.Events.Emit("previewReady");
			const pose = (id: number, snapshot: unknown) => host.Events.Emit("previewPoses", { id, snapshot });
			const request = () => host.Properties["poseRequest"] as { id: number } | null;
			const live = () => JSON.parse(viewport.Properties["livePoses"] ?? "[]") as { hideMissing?: boolean; poses?: FLiveViewportPose[]; };
			const marks = () => viewport.Properties["marks"] ?? "";
			const saved = marks();
			expect(map.Properties["marks"]).toBe(saved);
			pose(request()!.id, {
				sceneId: "bouncing-ball",
				entities: [
					{ sourceIndex: 0, localEntityId: "entity-1", pose: [0, 0, -0.5, 0, 0, 0, 1] },
					{ sourceIndex: 1, localEntityId: "entity-2", pose: [0, 0, 4.727687358856201, 0, 0, 0, 0.999999982885729] },
					{ sourceIndex: 2, localEntityId: "entity-3", pose: [0, -13, 8.5, 0, 0, 0, 1] },
					{ sourceIndex: 3, localEntityId: "entity-4", pose: [0, 0, 0, 0, 0, 0, 1] },
				],
			});
			expect(live()).toEqual({ hideMissing: true, poses: [
				{ Name: "Ground", Position: [0, -0.5, 0], Rotation: [0, 0, 0, 1] },
				{ Name: "Ball", Position: [0, 4.727687358856201, 0], Rotation: [0, 0, 0, 0.999999982885729] },
				{ Name: "Camera", Position: [0, 8.5, 13], Rotation: [0, 0, 0, 1] },
				{ Name: "Hints", Position: [0, 0, 0], Rotation: [0, 0, 0, 1] },
			] });
			expect(map.Properties["livePoses"]).toBe(viewport.Properties["livePoses"]);
			expect(JSON.parse(graph.Properties["livePoses"] ?? "[]")).toEqual({ hideMissing: true, poses: ["Ground", "Ball", "Camera", "Hints"].map(Name => ({ Name })) });
			await flushPromises();
			expect(ListedNames()).toEqual(["Ground", "Ball", "Camera", "Hints"]);
			graph.Events.Emit("reparent", JSON.stringify({ Name: "Ball", Parent: "Ground" }));
			expect(graph.Properties["names"]).toBe(savedNames);
			expect(graph.Properties["hierarchy"]).toBe(savedHierarchy);
			expect(marks()).toBe(saved);
			expect(map.Properties["marks"]).toBe(saved);
			expect(file.Text).toBe(text);
			const shown = ApplyLiveMarks(JSON.parse(saved) as FViewportMark[], live().poses ?? [], true);
			expect(shown.map((mark) => ({ Name: mark.Name, X: mark.X, Y: mark.Y, Z: mark.Z, Rotation: mark.Rotation }))).toEqual([
				{ Name: "Ground", X: 0, Y: -0.5, Z: 0, Rotation: [0, 0, 0, 1] },
				{ Name: "Ball", X: 0, Y: 4.727687358856201, Z: 0, Rotation: [0, 0, 0, 0.999999982885729] },
			]);
			viewport.Events.Emit("transform", JSON.stringify({ Name: "Ball", Position: [9, 9, 9] }));
			map.Events.Emit("move", JSON.stringify({ Name: "Ball", X: 9, Y: 9 }));
			map.Events.Emit("nudge", JSON.stringify({ Axis: "y", Delta: 1 }));
			expect(marks()).toBe(saved);
			expect(map.Properties["marks"]).toBe(saved);
			expect(file.Text).toBe(text);
			await wait(200);
			pose(request()!.id, {
				sceneId: "bouncing-ball",
				entities: [
					{ sourceIndex: 0, localEntityId: "entity-1", pose: [0, 0, -0.5, 0, 0, 0, 1] },
					{ sourceIndex: 1, localEntityId: "entity-2", pose: [0, 1.3936157472471677e-7, 0.49945348501205444, 0, 0, 0, 1.000000067179426] },
					{ sourceIndex: 2, localEntityId: "entity-3", pose: [0, -13, 8.5, 0, 0, 0, 1] },
					{ sourceIndex: 3, localEntityId: "entity-4", pose: [0, 0, 0, 0, 0, 0, 1] },
				],
			});
			const later = live().poses ?? [];
			expect(later.map((row) => row.Name)).toEqual(["Ground", "Ball", "Camera", "Hints"]);
			expect(later[0]?.Position).toEqual([0, -0.5, 0]);
			expect(later[1]?.Position).toEqual([0, 0.49945348501205444, -1.3936157472471677e-7]);
			expect(later[1]?.Rotation).toEqual([0, 0, 0, 1.000000067179426]);
			expect(later[2]?.Position).toEqual([0, 8.5, 13]);
			expect(later[3]?.Position).toEqual([0, 0, 0]);
			expect(map.Properties["livePoses"]).toBe(viewport.Properties["livePoses"]);
			expect(graph.Properties["names"]).toBe(savedNames);
			expect(graph.Properties["hierarchy"]).toBe(savedHierarchy);
			const mapShown = ApplyLiveMarks(JSON.parse(map.Properties["marks"] ?? "[]") as FViewportMark[], later, true);
			expect(mapShown.map((mark) => ({ Name: mark.Name, X: mark.X, Z: mark.Z }))).toEqual([
				{ Name: "Ground", X: 0, Z: 0 },
				{ Name: "Ball", X: 0, Z: -1.3936157472471677e-7 },
			]);
			expect(marks()).toBe(saved);
			expect(file.Text).toBe(text);
			first.form.Stop();
			expect(live()).toEqual([]);
			expect(map.Properties["livePoses"]).toBe("[]");
			expect(graph.Properties["livePoses"]).toBe("[]");
			expect(graph.Properties["names"]).toBe(savedNames);
			expect(graph.Properties["hierarchy"]).toBe(savedHierarchy);
			await flushPromises();
			expect(ListedNames()).toEqual(["Ground", "Ball", "Camera", "Hints"]);
		} finally { first.unmount(); }
	});
});

it("ignores TypeScript scene sources when matching live map poses", async () => {
	const { EditorLivePoseScene } = await import("../Source/EditorLivePoseScene");
	const live = new EditorLivePoseScene();
	const text = 'export const scene = { id: "moon", entities: [Ent("Lamp", [])] };';
	const snapshot = { sceneId: "moon", entities: [{ sourceIndex: 0, pose: [0, 0, 0, 0, 0, 0, 1] }] };
	expect(live.Match(snapshot, text)).toBeNull();
});
