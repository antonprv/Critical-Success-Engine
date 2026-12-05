// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { flushPromises } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FJsonValue, IStorageBackend } from "@cse/core/Engine/Storage/SettingsStorage";
import { Application, BrowserNative, StartProgram } from "@cse/program";
import { GetQuasarServices, type StatusBarController, type UiManifest } from "@cse/ui";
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
import KeymapPanel from "../UIComponents/KeymapPanel.vue";
import ModuleSelectionPanel from "../UIComponents/ModuleSelectionPanel.vue";
import ProjectPluginsPanel from "../UIComponents/ProjectPluginsPanel.vue";
import { ActiveEditor, EditorForm } from "../Source/EditorForm";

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
	return { form: ActiveEditor!, doc: Application.Host.Manager.Get("EditorShell")!, mount, unmount: () => app.unmount() };
}

const Before = "export class Counter {\n\tpublic Read(): number { return 1; }\n}\n";
const After = "export class Counter {\n\tpublic Read(): number { return 4; }\n}\n";

describe("Play method save", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("offers the saved C# source to the same running preview", async () => {
		const origin = "http://127.0.0.1:1234/";
		const previous = "public class Counter { public int Read() => 1; }";
		const saved = "public class Counter { public int Read() => 4; }";
		vi.stubGlobal("cse", { projects: {
			PrepareGamePreview: async () => origin,
			ReadGameModuleReadiness: async () => ({ server: 1, status: { state: "ready" } }),
		} });
		const { form, doc, mount, unmount } = await Open();
		try {
			const host = doc.Controller<{
				Properties: Record<string, unknown>;
			}>("GameHost");
			const code = doc.Controller<{
				Events: { Emit(name: string, ...args: string[]): void };
			}>("CodeHost");
			form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject");
			code.Events.Emit("saved", "Source/Counter.cs", saved, previous);
			expect(host.Properties["methodRequest"]).toBeNull();
			await form.Play();
			await flushPromises();
			const running = mount.querySelector("iframe[data-game-preview]");

			expect(running).not.toBeNull();
			code.Events.Emit("saved", "Source/Counter.cs", saved, previous);
			expect(host.Properties["methodRequest"]).toMatchObject({
				source: "Source/Counter.cs", text: saved,
			});
			await flushPromises();
			expect(mount.querySelector("iframe[data-game-preview]")).toBe(running);
		} finally {
			unmount();
			mount.remove();
		}
	});

	it("keeps the active preview iframe mounted when switching to Code and back", async () => {
		const origin = "http://127.0.0.1:1234/";
		vi.stubGlobal("cse", { projects: {
			PrepareGamePreview: async () => origin,
			ReadGameModuleReadiness: async () => ({ server: 1, status: { state: "ready" } }),
			ReleaseGamePreview: async () => undefined,
		} });
		const { form, mount, unmount } = await Open();
		const iframe = () => mount.querySelector("iframe[data-game-preview]");
		try {
			form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject");
			await form.Play();
			await flushPromises();
			const running = iframe();
			expect(running).not.toBeNull();
			form.ShowWorkspace("code");
			await flushPromises();
			expect(mount.querySelector('[data-code-host][data-shown="true"]')).not.toBeNull();
			expect(iframe()).toBe(running);
			expect(running!.closest(".win-split__pane[hidden]")).not.toBeNull();
			form.ShowWorkspace("edit");
			await flushPromises();
			expect(iframe()).toBe(running);
			form.Stop();
			await flushPromises();
			expect(iframe()).toBeNull();
		} finally {
			unmount();
			mount.remove();
		}
	});

	it("sets a method request from a saved body while Play is open", async () => {
		const origin = "http://127.0.0.1:1234/";
		vi.stubGlobal("cse", { projects: {
			PrepareGamePreview: async () => origin,
			ReadGameModuleReadiness: async () => ({ server: 1, status: { state: "ready" } }),
		} });
		const notify = vi.spyOn(GetQuasarServices(), "Notify").mockResolvedValue(() => undefined);
		const methodNotices = () => notify.mock.calls
			.map((call) => call[0])
			.filter((options): options is { message: string; caption: string; type: string } =>
				!!options && typeof options === "object"
				&& (options.message === "Updated the running method."
					|| options.message === "Kept the running method."));
		const deferredNotices = () => notify.mock.calls
			.map((call) => call[0])
			.filter((options): options is { message: string; caption: string; type: string } =>
				!!options && typeof options === "object"
				&& options.message === "Deferred the edit until Stop.");
		const first = await Open();
		try {
			const host = () => first.doc.Controller<{
				Properties: Record<string, unknown>;
				Events: { Emit(name: string, value?: unknown): void };
			}>("GameHost");
			const code = first.doc.Controller<{
				Events: { Emit(name: string, path?: unknown, text?: unknown, expected?: unknown): void };
			}>("CodeHost");
			const status = () => first.doc.Controller<StatusBarController>("Status").Panels[0]!.Text;
			first.form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject");
			code.Events.Emit("saved", "Source/Counter.ts", After, Before);
			code.Events.Emit("saved", "Source/Counter.ts", After.replace("class Counter", "class Counter2"), Before);
			expect(host().Properties["methodRequest"]).toBeNull();
			expect(deferredNotices()).toEqual([]);

			await first.form.Play();
			expect(host().Properties["url"]).toBe(origin);
			code.Events.Emit("saved", "Source/Counter.ts");
			code.Events.Emit("saved", "Source/Counter.ts", After.replace("class Counter", "class Counter2"), Before);
			code.Events.Emit("saved", "Source/Counter.ts", `// note\n${Before}`, Before);
			expect(host().Properties["methodRequest"]).toBeNull();
			expect(host().Properties["url"]).toBe(origin);
			expect(methodNotices()).toEqual([]);
			expect(deferredNotices()).toEqual([expect.objectContaining({
				message: "Deferred the edit until Stop.",
				caption: "No Play revision",
				type: "warning",
				timeout: 3000,
				position: "bottom-right",
				group: false,
				html: false,
			})]);

			code.Events.Emit("saved", "Source/Counter.ts", After, Before);
			expect(host().Properties["url"]).toBe(origin);
			const request = host().Properties["methodRequest"] as {
				id: number; componentName: string; methodName: string; body: string;
			};
			expect(request).toMatchObject({
				componentName: "Counter",
				methodName: "Read",
				body: " return 4; ",
			});
			expect(request.id).toBeGreaterThan(0);
			host().Events.Emit("previewMethodBody", { id: request.id + 50, result: "applied" });
			expect(host().Properties["methodRequest"]).toEqual(request);
			expect(methodNotices()).toEqual([]);
			host().Events.Emit("previewMethodBody", { id: request.id, result: "deferred" });
			expect(host().Properties["methodRequest"]).toBeNull();
			expect(status()).toBe("Kept the running method.");
			expect(methodNotices()).toEqual([expect.objectContaining({
				message: "Kept the running method.",
				caption: "No Play revision · Counter.Read",
				type: "warning",
				timeout: 3000,
				position: "bottom-right",
				group: false,
				html: false,
			})]);

			code.Events.Emit("saved", "Source/Counter.ts", After, Before);
			const applied = host().Properties["methodRequest"] as { id: number };
			expect(applied.id).toBeGreaterThan(request.id);
			host().Events.Emit("previewMethodBody", { id: applied.id, result: "applied" });
			expect(host().Properties["methodRequest"]).toBeNull();
			expect(status()).toBe("Updated the running method.");
			expect(methodNotices()[1]).toMatchObject({
				message: "Updated the running method.",
				caption: "Play r1 · Counter.Read",
				type: "positive",
			});

			code.Events.Emit("saved", "Source/Counter.ts", Before, After);
			const again = host().Properties["methodRequest"] as { id: number };
			expect(again.id).toBeGreaterThan(applied.id);
			host().Events.Emit("previewMethodBody", { id: again.id, result: "deferred" });
			expect(host().Properties["methodRequest"]).toBeNull();
			expect(status()).toBe("Kept the running method.");
			expect(methodNotices()[2]).toMatchObject({
				caption: "Play r1 · Counter.Read",
				type: "warning",
			});
			code.Events.Emit("saved", "Source/Counter.ts", `const Speed = 2;\n${Before}`, `const Speed = 1;\n${Before}`);
			expect(host().Properties["methodRequest"]).toBeNull();
			expect(host().Properties["url"]).toBe(origin);
			expect(deferredNotices().at(-1)).toMatchObject({
				message: "Deferred the edit until Stop.",
				caption: "Play r1",
			});

			first.form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject");
			const switched = status();
			host().Events.Emit("previewMethodBody", { id: again.id, result: "applied" });
			code.Events.Emit("saved", "Source/Counter.ts", After, Before);
			expect(host().Properties["url"]).toBe("");
			expect(host().Properties["methodRequest"]).toBeNull();
			expect(status()).toBe(switched);
			expect(methodNotices()).toHaveLength(3);

			await first.form.Play();
			code.Events.Emit("saved", "Source/Counter.ts", After, Before);
			const replay = host().Properties["methodRequest"] as { id: number };
			host().Events.Emit("previewMethodBody", { id: replay.id, result: "applied" });
			expect(methodNotices()[3]).toMatchObject({
				caption: "Play r1 · Counter.Read",
				type: "positive",
			});
			first.form.Stop();
			code.Events.Emit("saved", "Source/Counter.ts", Before, After);
			code.Events.Emit("saved", "Source/Counter.ts", `const Speed = 2;\n${Before}`, `const Speed = 1;\n${Before}`);
			expect(methodNotices()).toHaveLength(4);
			expect(deferredNotices()).toHaveLength(2);
		}
		finally {
			notify.mockRestore();
			first.unmount();
		}
	});
});
