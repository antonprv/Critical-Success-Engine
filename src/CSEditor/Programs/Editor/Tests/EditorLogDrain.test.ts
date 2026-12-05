// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { flushPromises } from "@vue/test-utils";
import { expect, it, vi } from "vitest";
import type { FJsonValue, IStorageBackend } from "@cse/core/Engine/Storage/SettingsStorage";
import { Application, BrowserNative, StartProgram } from "@cse/program";
import type { StatusBarController, CSUiDocument, UiManifest } from "@cse/ui";
import BrowserList from "../UIComponents/BrowserList.vue";
import CodeHost from "../UIComponents/CodeHost.vue";
import CodeSurface from "../UIComponents/CodeSurface.vue";
import DesignPreview from "../UIComponents/DesignPreview.vue";
import DesignerHost from "../UIComponents/DesignerHost.vue";
import GameHost from "../UIComponents/GameHost.vue";
import GraphList from "../UIComponents/GraphList.vue";
import InputMapsPanel from "../UIComponents/InputMapsPanel.vue";
import InspectorPane from "../UIComponents/InspectorPane.vue";
import KeymapPanel from "../UIComponents/KeymapPanel.vue";
import ModuleSelectionPanel from "../UIComponents/ModuleSelectionPanel.vue";
import PluginSurface from "../UIComponents/PluginSurface.vue";
import PreferencesTabs from "../UIComponents/PreferencesTabs.vue";
import ProjectPluginsPanel from "../UIComponents/ProjectPluginsPanel.vue";
import SceneMap from "../UIComponents/SceneMap.vue";
import ViewportHost from "../UIComponents/ViewportHost.vue";
import { ActiveEditor, EditorForm } from "../Source/EditorForm";

const Content = join(import.meta.dirname, "../Content/UI");
const Manifest = JSON.parse(readFileSync(join(Content, "Ui.manifest.json"), "utf8")) as UiManifest;
const Documents = Object.fromEntries(Manifest.Documents.map(entry => [entry.Path, readFileSync(join(Content, entry.Path), "utf8")]));

class KeepingBackend implements IStorageBackend {
	public readonly Name = "Memory";
	public constructor(private readonly _kept: Record<string, FJsonValue>) {}
	public async Load(): Promise<Record<string, FJsonValue>> { return { ...this._kept }; }
	public async Write(key: string, value: FJsonValue): Promise<void> { this._kept[key] = value; }
	public async Remove(key: string): Promise<void> { delete this._kept[key]; }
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
			"KeymapPanel.vue": { default: KeymapPanel },
			"ModuleSelectionPanel.vue": { default: ModuleSelectionPanel },
			"ProjectPluginsPanel.vue": { default: ProjectPluginsPanel },
		},
		Main: async () => { await Application.Run(EditorForm, "EditorShell"); },
	});
	await flushPromises();
	return {
		form: ActiveEditor!,
		doc: Application.Host.Manager.Get("EditorShell")!,
		unmount: () => app.unmount(),
	};
}

const Status = (doc: CSUiDocument) => doc.Controller<StatusBarController>("Status").Panels[0]!.Text;
const File = "C:/Moon/Moon.cseproject";
const Origin = "http://127.0.0.1:1234/";

function Host(end: (file: string) => Promise<void>, stopServer: () => void) {
	return {
		projects: {
			PrepareGamePreview: async () => Origin,
			ReadGameModuleReadiness: async () => ({ server: 1, status: { state: "ready" as const } }),
			BeginGamePreviewLog: async () => `${Origin}#cse-log-session=${"ab".repeat(32)}`,
			EndGamePreviewLog: end,
			StopProjectServer: stopServer,
		},
	};
}

type FGameHost = {
	Properties: Record<string, unknown>;
	Events: { Emit(name: string, value: unknown): void };
};

it("revokes the log session only after the preview drain and leaves the server running", async () => {
	const order: string[] = [];
	const end = vi.fn(async () => { order.push("revoke"); });
	const stopServer = vi.fn();
	vi.stubGlobal("cse", Host(end, stopServer));
	const first = await Open();
	try {
		first.form.ShowProject("Moon", [], [], File);
		await first.form.Play();
		const host = first.doc.Controller<FGameHost>("GameHost");
		expect(String(host.Properties["url"])).toContain("127.0.0.1:1234");
		first.form.Stop();
		await flushPromises();
		expect(end).not.toHaveBeenCalled();
		expect(stopServer).not.toHaveBeenCalled();
		expect(String(host.Properties["url"])).toContain("127.0.0.1:1234");
		const id = host.Properties["drainRequest"];
		expect(id).toEqual(expect.any(Number));
		first.form.Stop();
		expect(host.Properties["drainRequest"]).toBe(id);
		order.push("drain");
		host.Events.Emit("previewDrain", { id, ok: false });
		await flushPromises();
		expect(order).toEqual(["drain", "revoke"]);
		expect(end).toHaveBeenCalledOnce();
		expect(end).toHaveBeenCalledWith(File);
		expect(stopServer).not.toHaveBeenCalled();
		expect(host.Properties["url"]).toBe("");
		expect(host.Properties["drainRequest"]).toBeNull();
		expect(Status(first.doc)).toBe("Game log delivery was not fully acknowledged.");
	} finally {
		first.unmount();
		vi.unstubAllGlobals();
	}
});

it("drains the game log before telling the desktop window it may close", async () => {
	const order: string[] = [];
	const end = vi.fn(async () => { order.push("revoke"); });
	const finished = vi.fn();
	let requestDrain: (id: number) => void = () => {};
	vi.stubGlobal("cse", {
		...Host(end, () => {}),
		editorClose: {
			OnDrain: (handler: (id: number) => void) => { requestDrain = handler; },
			Finished: (id: number, ok: boolean) => { order.push("finished"); finished(id, ok); },
		},
	});
	const first = await Open();
	try {
		first.form.ShowProject("Moon", [], [], File);
		await first.form.Play();
		const host = first.doc.Controller<FGameHost>("GameHost");
		requestDrain(4);
		await flushPromises();
		expect(end).not.toHaveBeenCalled();
		expect(finished).not.toHaveBeenCalled();
		expect(String(host.Properties["url"])).toContain("127.0.0.1:1234");
		order.push("drain");
		host.Events.Emit("previewDrain", { id: host.Properties["drainRequest"], ok: true });
		await flushPromises();
		expect(order).toEqual(["drain", "revoke", "finished"]);
		expect(finished).toHaveBeenCalledWith(4, true);
		expect(end).toHaveBeenCalledOnce();
	} finally {
		first.unmount();
		vi.unstubAllGlobals();
	}
});

it("answers a window close without revoking when play is not open", async () => {
	const end = vi.fn(async () => {});
	const finished = vi.fn();
	let requestDrain: (id: number) => void = () => {};
	vi.stubGlobal("cse", {
		...Host(end, () => {}),
		editorClose: {
			OnDrain: (handler: (id: number) => void) => { requestDrain = handler; },
			Finished: (id: number, ok: boolean) => { finished(id, ok); },
		},
	});
	const first = await Open();
	try {
		first.form.ShowProject("Moon", [], [], File);
		requestDrain(2);
		await flushPromises();
		expect(end).not.toHaveBeenCalled();
		expect(finished).toHaveBeenCalledWith(2, true);
	} finally {
		first.unmount();
		vi.unstubAllGlobals();
	}
});

it("shares an in-flight stop drain with the window close", async () => {
	const end = vi.fn(async () => {});
	const finished = vi.fn();
	let requestDrain: (id: number) => void = () => {};
	vi.stubGlobal("cse", {
		...Host(end, () => {}),
		editorClose: {
			OnDrain: (handler: (id: number) => void) => { requestDrain = handler; },
			Finished: (id: number, ok: boolean) => { finished(id, ok); },
		},
	});
	const first = await Open();
	try {
		first.form.ShowProject("Moon", [], [], File);
		await first.form.Play();
		const host = first.doc.Controller<FGameHost>("GameHost");
		first.form.Stop();
		await flushPromises();
		const id = host.Properties["drainRequest"];
		requestDrain(6);
		await flushPromises();
		expect(host.Properties["drainRequest"]).toBe(id);
		expect(end).not.toHaveBeenCalled();
		host.Events.Emit("previewDrain", { id, ok: false });
		await flushPromises();
		expect(finished).toHaveBeenCalledWith(6, false);
		expect(end).toHaveBeenCalledOnce();
		expect(Status(first.doc)).toBe("Game log delivery was not fully acknowledged.");
	} finally {
		first.unmount();
		vi.unstubAllGlobals();
	}
});

it("clears the preview without a failure status when the drain is acknowledged", async () => {
	const end = vi.fn(async () => {});
	vi.stubGlobal("cse", Host(end, () => {}));
	const first = await Open();
	try {
		first.form.ShowProject("Moon", [], [], File);
		await first.form.Play();
		const host = first.doc.Controller<FGameHost>("GameHost");
		first.form.Stop();
		await flushPromises();
		host.Events.Emit("previewDrain", { id: host.Properties["drainRequest"], ok: true });
		await flushPromises();
		expect(end).toHaveBeenCalledOnce();
		expect(host.Properties["url"]).toBe("");
		expect(Status(first.doc)).not.toBe("Game log delivery was not fully acknowledged.");
	} finally {
		first.unmount();
		vi.unstubAllGlobals();
	}
});

it("keeps a managed exception stack through Play and an acknowledged Stop", async () => {
	const message = "[C#] Mover on \"Cart\": InvalidOperationException: broken"
		+ " at Faulty.Update() in C:/Games/Moon/Source/Player.cs:line 14";
	const end = vi.fn(async () => {});
	const stopServer = vi.fn();
	vi.stubGlobal("cse", {
		projects: {
			...Host(end, stopServer).projects,
			ReadProjectLogs: async () => ({
				server: 1,
				records: [{
					Sequence: 1,
					Time: "2026-12-05T00:00:00.000Z",
					Severity: "Error",
					Category: "Runtime",
					Message: message,
					Project: File,
				}],
			}),
		},
	});
	const first = await Open();
	try {
		const output = first.doc.Controller<{ Value: string }>("PageConsole");
		first.form.ShowProject("Moon", [], [], File);
		await flushPromises();
		await first.form.Play();
		const host = first.doc.Controller<FGameHost>("GameHost");
		expect(String(host.Properties["url"])).toContain("127.0.0.1:1234");
		expect(output.Value).toContain("InvalidOperationException: broken");
		expect(output.Value).toContain("Faulty.Update()");
		expect(output.Value).toContain("Player.cs:line 14");
		first.form.Stop();
		await flushPromises();
		host.Events.Emit("previewDrain", { id: host.Properties["drainRequest"], ok: true });
		await flushPromises();
		expect(end).toHaveBeenCalledOnce();
		expect(end).toHaveBeenCalledWith(File);
		expect(stopServer).not.toHaveBeenCalled();
		expect(host.Properties["url"]).toBe("");
		expect(output.Value).toContain("InvalidOperationException: broken");
		expect(output.Value).toContain("Faulty.Update()");
		expect(output.Value).toContain("Player.cs:line 14");
	} finally {
		first.unmount();
		vi.unstubAllGlobals();
	}
});
