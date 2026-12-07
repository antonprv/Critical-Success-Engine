// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { flushPromises } from "@vue/test-utils";
import { expect, it, vi } from "vitest";
import type { FJsonValue, IStorageBackend } from "@cse/core/Engine/Storage/SettingsStorage";
import { Application, BrowserNative, StartProgram } from "@cse/program";
import type { CSTextBoxController, UiManifest } from "@cse/ui";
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
import { ProjectLogConsoleLine, type FEditorProjectLogRecord } from "../Source/EditorProjectLog";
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
	return { form: ActiveEditor!, doc: Application.Host.Manager.Get("EditorShell")!, unmount: () => app.unmount() };
}

const Record = (sequence: number, severity: string, category: string, message: string): FEditorProjectLogRecord => ({
	Sequence: sequence, Time: "2026-12-05T00:00:00.000Z", Severity: severity,
	Category: category, Message: message, Project: "C:/Games/Moon/Moon.cseproject",
});

it("filters the project console by search, severity and category without dropping the buffer", async () => {
	const info = ProjectLogConsoleLine(Record(1, "Info", "Server", "Project server ready"));
	const error = ProjectLogConsoleLine(Record(2, "Error", "Runtime", "note (extra): kept"));
	vi.stubGlobal("cse", {
		projects: { ReadProjectLogs: async () => ({ server: 1, records: [Record(1, "Info", "Server", "Project server ready"), Record(2, "Error", "Runtime", "note (extra): kept")] }) },
	});
	const first = await Open();
	try {
		const search = first.doc.Controller<CSTextBoxController>("ConsoleSearch");
		const severity = first.doc.Controller<CSTextBoxController>("ConsoleSeverity");
		const category = first.doc.Controller<CSTextBoxController>("ConsoleCategory");
		const output = first.doc.Controller<CSTextBoxController>("PageConsole");
		expect(search.Visible).toBe(false);
		first.form.ToggleConsole();
		expect(search.Visible).toBe(true);
		expect(severity.Visible).toBe(true);
		expect(category.Visible).toBe(true);
		first.form.ShowProject("Moon", [], [], "C:/Games/Moon/Moon.cseproject");
		await flushPromises();
		expect(output.Value).toContain(info);
		expect(output.Value).toContain(error);
		severity.Input("error");
		expect(output.Value).toBe(error);
		severity.Input("");
		category.Input("Server");
		expect(output.Value).toBe(info);
		category.Input("");
		search.Input("extra");
		expect(output.Value).toBe(error);
		search.Input("");
		expect(output.Value).toContain(info);
		expect(output.Value).toContain("Moon");
		first.doc.Controller<{ PerformClick(): void }>("ClearConsole").PerformClick();
		expect(output.Value).toBe("");
	} finally {
		first.unmount();
		vi.unstubAllGlobals();
	}
});

it("shows one console row when the same project line arrives again", async () => {
	const error = ProjectLogConsoleLine(Record(2, "Error", "Runtime", "note (extra): kept"));
	vi.stubGlobal("cse", {
		projects: {
			ReadProjectLogs: async () => ({
				server: 1,
				records: [
					Record(1, "Info", "Server", "Project server ready"),
					Record(2, "Error", "Runtime", "note (extra): kept"),
					Record(3, "Error", "Runtime", "note (extra): kept"),
				],
			}),
		},
	});
	const first = await Open();
	try {
		first.form.ToggleConsole();
		first.form.ShowProject("Moon", [], [], "C:/Games/Moon/Moon.cseproject");
		await flushPromises();
		const output = first.doc.Controller<CSTextBoxController>("PageConsole");
		expect(output.Value.split("\n").filter((line) => line.includes("note (extra): kept"))).toEqual([`${error} (x2)`]);
	} finally {
		first.unmount();
		vi.unstubAllGlobals();
	}
});

it("copies the visible console text and leaves the buffer in place", async () => {
	const error = ProjectLogConsoleLine(Record(2, "Error", "Runtime", "note (extra): kept"));
	const writeText = vi.fn(async () => undefined);
	vi.stubGlobal("cse", {
		projects: {
			ReadProjectLogs: async () => ({
				server: 1,
				records: [
					Record(1, "Info", "Server", "Project server ready"),
					Record(2, "Error", "Runtime", "note (extra): kept"),
					Record(3, "Error", "Runtime", "note (extra): kept"),
				],
			}),
		},
	});
	vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
	const first = await Open();
	try {
		const copy = first.doc.Controller<{ Visible: boolean; PerformClick(): void }>("CopyConsole");
		expect(copy.Visible).toBe(false);
		first.form.ToggleConsole();
		expect(copy.Visible).toBe(true);
		first.form.ShowProject("Moon", [], [], "C:/Games/Moon/Moon.cseproject");
		await flushPromises();
		const output = first.doc.Controller<CSTextBoxController>("PageConsole");
		first.doc.Controller<CSTextBoxController>("ConsoleSeverity").Input("error");
		const visible = `${error} (x2)`;
		expect(output.Value).toBe(visible);
		copy.PerformClick();
		await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
		expect(writeText).toHaveBeenCalledWith(visible);
		expect(output.Value).toBe(visible);
	} finally {
		first.unmount();
		vi.unstubAllGlobals();
	}
});

it("opens a project source from a console double-click when the row has a file and line", async () => {
	const message = "at C:/Games/Moon/Source/Player.ts:14:2 boom";
	vi.stubGlobal("cse", {
		projects: {
			ReadProjectLogs: async () => ({
				server: 1,
				records: [Record(1, "Error", "Runtime", message)],
			}),
		},
	});
	const first = await Open();
	try {
		vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
			if (String(input).includes("/cse-text")) return new Response("export const player = 1;\n", { status: 200 });
			throw new Error(`Unexpected fetch ${String(input)}`);
		}));
		first.form.ToggleConsole();
		first.form.ShowProject("Moon", [], [], "C:/Games/Moon/Moon.cseproject");
		await flushPromises();
		const box = document.querySelector<HTMLTextAreaElement>("[data-name=\"PageConsole\"] textarea, textarea[data-name=\"PageConsole\"]");
		expect(box).not.toBeNull();
		box!.selectionStart = 0;
		box!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
		await flushPromises();
		expect(document.querySelector("[data-code-path]")?.getAttribute("data-code-path") ?? "").toBe("");
		expect(first.doc.Controller<{ Panels: { Text: string }[] }>("Status").Panels[0]?.Text).toBe("No source location");
		const offset = box!.value.indexOf("Player.ts");
		expect(offset).toBeGreaterThan(0);
		box!.selectionStart = offset;
		box!.selectionEnd = offset + "Player.ts".length;
		box!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
		await flushPromises();
		await vi.waitFor(() => expect(document.querySelector("[data-code-path]")?.getAttribute("data-code-path")).toBe("Source/Player.ts"));
		expect(document.querySelector("[data-code-line]")?.getAttribute("data-code-line")).toBe("14");
	} finally {
		first.unmount();
		vi.unstubAllGlobals();
	}
});

it("navigates by the structured caller instead of a misleading display message", async () => {
	const message = "at C:/Games/Moon/Source/Wrong.ts:99:2 legacy text";
	const record = {
		...Record(1, "Error", "Gameplay", message),
		SourceFile: "C:/Games/Moon/Source/Player.ts", SourceLine: 14,
		Stack: "Error: fault\n    at Update",
	};
	vi.stubGlobal("cse", {
		projects: { ReadProjectLogs: async () => ({ server: 1, records: [
			record, { ...record, Sequence: 2, SourceLine: 15 },
			{ ...record, Sequence: 3, SourceLine: 15 },
		] }) },
	});
	const first = await Open();
	try {
		const fetchText = vi.fn(async (input: RequestInfo | URL) => {
			if (String(input).includes("/cse-text")) return new Response("export const player = 1;\n");
			throw new Error(`Unexpected fetch ${String(input)}`);
		});
		vi.stubGlobal("fetch", fetchText);
		first.form.ToggleConsole();
		first.form.ShowProject("Moon", [], [], "C:/Games/Moon/Moon.cseproject");
		await flushPromises();
		first.form.Stop();
		await flushPromises();
		first.doc.Controller<CSTextBoxController>("ConsoleCategory").Input("Gameplay");
		await flushPromises();
		const box = document.querySelector<HTMLTextAreaElement>(
			"[data-name=\"PageConsole\"] textarea, textarea[data-name=\"PageConsole\"]",
		);
		expect(box).not.toBeNull();
		const rows = box!.value.split("\n");
		expect(rows).toHaveLength(2);
		expect(rows[0]).toContain("Error: fault");
		expect(rows[1]).toContain("(x2)");
		box!.selectionStart = box!.value.indexOf("legacy text");
		box!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
		await flushPromises();
		await vi.waitFor(() => expect(document.querySelector("[data-code-path]")?.getAttribute("data-code-path")).toBe("Source/Player.ts"));
		expect(document.querySelector("[data-code-line]")?.getAttribute("data-code-line")).toBe("14");
		first.form.ShowWorkspace("edit");
		await flushPromises();
		const current = document.querySelector<HTMLTextAreaElement>(
			"[data-name=\"PageConsole\"] textarea, textarea[data-name=\"PageConsole\"]",
		);
		expect(current?.isConnected).toBe(true);
		expect(current!.value.lastIndexOf("legacy text")).toBeGreaterThan(current!.value.indexOf("legacy text"));
		current!.selectionStart = current!.value.lastIndexOf("legacy text");
		current!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
		await flushPromises();
		await vi.waitFor(() => expect(document.querySelector("[data-code-line]")?.getAttribute("data-code-line")).toBe("15"));
		expect(fetchText.mock.calls.some(([url]) => String(url).includes("Wrong.ts"))).toBe(false);
	} finally {
		first.unmount();
		vi.unstubAllGlobals();
	}
});

it("opens the C# caller when the runtime row also has a JavaScript call site", async () => {
	const caller = "C:/Games/Moon/Source/Player.cs(14): careful";
	const message = "[C#] " + caller
		+ " at C:/Repos/Engine/GameScripts.ts:119:8";
	vi.stubGlobal("cse", {
		projects: {
			ReadProjectLogs: async () => ({
				server: 1,
				records: [Record(1, "Warning", "Runtime", message)],
			}),
		},
	});
	const first = await Open();
	try {
		vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
			if (String(input).includes("/cse-text")) {
				return new Response("class Player {}\n", { status: 200 });
			}
			throw new Error(`Unexpected fetch ${String(input)}`);
		}));
		first.form.ToggleConsole();
		first.form.ShowProject("Moon", [], [], "C:/Games/Moon/Moon.cseproject");
		await flushPromises();
		const box = document.querySelector<HTMLTextAreaElement>(
			"[data-name=\"PageConsole\"] textarea, textarea[data-name=\"PageConsole\"]",
		);
		expect(box).not.toBeNull();
		const offset = box!.value.indexOf("Player.cs");
		expect(offset).toBeGreaterThan(0);
		box!.selectionStart = offset;
		box!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
		await flushPromises();
		await vi.waitFor(() => expect(
			document.querySelector("[data-code-path]")?.getAttribute("data-code-path"),
		).toBe("Source/Player.cs"));
		expect(document.querySelector("[data-code-line]")?.getAttribute("data-code-line")).toBe("14");
	} finally {
		first.unmount();
		vi.unstubAllGlobals();
	}
});

it("opens the C# file from a managed stack frame written as File.cs:line N", async () => {
	const message = "[at ScriptWorld (C:/Repos/Engine/GameScripts.ts:119:8)]"
		+ " [C#] Mover on \"Cart\": InvalidOperationException: broken"
		+ " at Faulty.Update() in C:/Games/Moon/Source/Player.cs:line 14";
	vi.stubGlobal("cse", {
		projects: {
			ReadProjectLogs: async () => ({
				server: 1,
				records: [Record(1, "Error", "Runtime", message)],
			}),
		},
	});
	const first = await Open();
	try {
		vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
			if (String(input).includes("/cse-text")) {
				return new Response("class Player {}\n", { status: 200 });
			}
			throw new Error(`Unexpected fetch ${String(input)}`);
		}));
		first.form.ToggleConsole();
		first.form.ShowProject("Moon", [], [], "C:/Games/Moon/Moon.cseproject");
		await flushPromises();
		const box = document.querySelector<HTMLTextAreaElement>(
			"[data-name=\"PageConsole\"] textarea, textarea[data-name=\"PageConsole\"]",
		);
		expect(box).not.toBeNull();
		const offset = box!.value.indexOf("Player.cs:line 14");
		expect(offset).toBeGreaterThan(0);
		box!.selectionStart = offset;
		box!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
		await flushPromises();
		await vi.waitFor(() => expect(
			document.querySelector("[data-code-path]")?.getAttribute("data-code-path"),
		).toBe("Source/Player.cs"));
		expect(document.querySelector("[data-code-line]")?.getAttribute("data-code-line")).toBe("14");
	} finally {
		first.unmount();
		vi.unstubAllGlobals();
	}
});

it("opens the first managed frame when a later engine frame follows it", async () => {
	const project = "C:/Games/Moon/Source/Scripts/CPlayerStats.cs";
	const opened = "Source/Scripts/CPlayerStats.cs";
	const host = "C:/Repos/Critical-Success-Engine/src/CSEngine/Modules/Scripting/CSharp/ScriptHost.cs";
	const message = "[at ScriptWorld (http://127.0.0.1:5173/Source/Engine/Runtime/GameScripts.ts:81:53)]"
		+ " [C#] LegacyShared on \"Ball\": InvalidOperationException: broken"
		+ ` at NativeProbe.A.CPlayerStats.Awake() in ${project.replaceAll("/", "\\")}:line 20`
		+ ` at CSEngine.CSScriptHost.Execute() in ${host.replaceAll("/", "\\")}:line 418`;
	vi.stubGlobal("cse", {
		projects: {
			ReadProjectLogs: async () => ({
				server: 1,
				records: [Record(1, "Error", "Runtime", message)],
			}),
		},
	});
	const first = await Open();
	try {
		const fetchText = vi.fn(async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes("/cse-text") && url.includes("CPlayerStats.cs")) {
				return new Response("public class CPlayerStats {}\n", { status: 200 });
			}
			if (url.includes("/cse-text")) return new Response(null, { status: 404 });
			throw new Error(`Unexpected fetch ${url}`);
		});
		vi.stubGlobal("fetch", fetchText);
		first.form.ToggleConsole();
		first.form.ShowProject("Moon", [], [], "C:/Games/Moon/Moon.cseproject");
		await flushPromises();
		const box = document.querySelector<HTMLTextAreaElement>(
			"[data-name=\"PageConsole\"] textarea, textarea[data-name=\"PageConsole\"]",
		);
		expect(box).not.toBeNull();
		const offset = box!.value.indexOf("CPlayerStats.cs:line 20");
		expect(offset).toBeGreaterThan(0);
		box!.selectionStart = offset;
		box!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
		await flushPromises();
		await vi.waitFor(() => expect(
			document.querySelector("[data-code-path]")?.getAttribute("data-code-path"),
		).toBe(opened));
		expect(document.querySelector("[data-code-line]")?.getAttribute("data-code-line")).toBe("20");
		expect(document.querySelector("[data-code-host]")?.getAttribute("data-code-path")).toBe(opened);
		expect(document.querySelector("[data-code-host]")?.getAttribute("data-code-line")).toBe("20");
		expect(document.querySelector("[data-code-host]")?.getAttribute("data-shown")).toBe("true");
		expect(fetchText.mock.calls.filter(([url]) => String(url).includes("CPlayerStats.cs"))).toHaveLength(2);
		expect(fetchText.mock.calls.some(([url]) => String(url).includes("ScriptHost.cs"))).toBe(false);
	} finally {
		first.unmount();
		vi.unstubAllGlobals();
	}
});

it("keeps a managed exception stack in the console after Stop", async () => {
	const message = "[C#] Mover on \"Cart\": InvalidOperationException: broken"
		+ " at Faulty.Update() in C:/Games/Moon/Source/Player.cs:line 14";
	vi.stubGlobal("cse", {
		projects: {
			ReadProjectLogs: async () => ({
				server: 1,
				records: [Record(1, "Error", "Runtime", message)],
			}),
		},
	});
	const first = await Open();
	try {
		first.form.ToggleConsole();
		first.form.ShowProject("Moon", [], [], "C:/Games/Moon/Moon.cseproject");
		await flushPromises();
		const box = document.querySelector<HTMLTextAreaElement>(
			"[data-name=\"PageConsole\"] textarea, textarea[data-name=\"PageConsole\"]",
		);
		expect(box).not.toBeNull();
		expect(box!.value).toContain("InvalidOperationException: broken");
		expect(box!.value).toContain("Faulty.Update()");
		expect(box!.value).toContain("Player.cs:line 14");
		first.form.Stop();
		await flushPromises();
		expect(box!.value).toContain("InvalidOperationException: broken");
		expect(box!.value).toContain("Faulty.Update()");
		expect(box!.value).toContain("Player.cs:line 14");
	} finally {
		first.unmount();
		vi.unstubAllGlobals();
	}
});

it("filters a managed exception stack after Stop without dropping it", async () => {
	const message = "[C#] Mover on \"Cart\": InvalidOperationException: broken"
		+ " at Faulty.Update() in C:/Games/Moon/Source/Player.cs:line 14";
	const error = ProjectLogConsoleLine(Record(1, "Error", "Runtime", message));
	vi.stubGlobal("cse", {
		projects: {
			ReadProjectLogs: async () => ({
				server: 1,
				records: [Record(1, "Error", "Runtime", message)],
			}),
		},
	});
	const first = await Open();
	try {
		const search = first.doc.Controller<CSTextBoxController>("ConsoleSearch");
		const severity = first.doc.Controller<CSTextBoxController>("ConsoleSeverity");
		const output = first.doc.Controller<CSTextBoxController>("PageConsole");
		first.form.ToggleConsole();
		first.form.ShowProject("Moon", [], [], "C:/Games/Moon/Moon.cseproject");
		await flushPromises();
		first.form.Stop();
		await flushPromises();
		severity.Input("error");
		expect(output.Value).toBe(error);
		expect(output.Value).toContain("Faulty.Update()");
		expect(output.Value).toContain("Player.cs:line 14");
		severity.Input("");
		search.Input("no-such-stack-token");
		expect(output.Value).not.toContain("InvalidOperationException");
		search.Input("");
		expect(output.Value).toContain("InvalidOperationException: broken");
		expect(output.Value).toContain("Faulty.Update()");
		expect(output.Value).toContain("Player.cs:line 14");
	} finally {
		first.unmount();
		vi.unstubAllGlobals();
	}
});

it("groups a repeated managed exception stack after Stop", async () => {
	const message = "[C#] Mover on \"Cart\": InvalidOperationException: broken"
		+ " at Faulty.Update() in C:/Games/Moon/Source/Player.cs:line 14";
	const error = ProjectLogConsoleLine(Record(1, "Error", "Runtime", message));
	vi.stubGlobal("cse", {
		projects: {
			ReadProjectLogs: async () => ({
				server: 1,
				records: [
					Record(1, "Error", "Runtime", message),
					Record(2, "Error", "Runtime", message),
				],
			}),
		},
	});
	const first = await Open();
	try {
		const severity = first.doc.Controller<CSTextBoxController>("ConsoleSeverity");
		const output = first.doc.Controller<CSTextBoxController>("PageConsole");
		first.form.ToggleConsole();
		first.form.ShowProject("Moon", [], [], "C:/Games/Moon/Moon.cseproject");
		await flushPromises();
		first.form.Stop();
		await flushPromises();
		severity.Input("error");
		expect(output.Value).toBe(`${error} (x2)`);
		expect(output.Value).toContain("InvalidOperationException: broken");
		expect(output.Value).toContain("Faulty.Update()");
		expect(output.Value).toContain("Player.cs:line 14");
		expect(output.Value.split("\n")).toHaveLength(1);
	} finally {
		first.unmount();
		vi.unstubAllGlobals();
	}
});

it("copies the grouped stack after Stop and leaves the buffer", async () => {
	const message = "[C#] Mover on \"Cart\": InvalidOperationException: broken"
		+ " at Faulty.Update() in C:/Games/Moon/Source/Player.cs:line 14";
	const error = ProjectLogConsoleLine(Record(1, "Error", "Runtime", message));
	const visible = `${error} (x2)`;
	const writeText = vi.fn(async () => undefined);
	vi.stubGlobal("cse", {
		projects: {
			ReadProjectLogs: async () => ({
				server: 1,
				records: [
					Record(1, "Error", "Runtime", message),
					Record(2, "Error", "Runtime", message),
				],
			}),
		},
	});
	vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
	const first = await Open();
	try {
		const copy = first.doc.Controller<{ PerformClick(): void }>("CopyConsole");
		const severity = first.doc.Controller<CSTextBoxController>("ConsoleSeverity");
		const output = first.doc.Controller<CSTextBoxController>("PageConsole");
		const status = first.doc.Controller<{ Panels: { Text: string }[] }>("Status");
		first.form.ToggleConsole();
		first.form.ShowProject("Moon", [], [], "C:/Games/Moon/Moon.cseproject");
		await flushPromises();
		first.form.Stop();
		await flushPromises();
		severity.Input("error");
		expect(output.Value).toBe(visible);
		copy.PerformClick();
		await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
		expect(writeText).toHaveBeenCalledWith(visible);
		expect(output.Value).toBe(visible);
		expect(output.Value).not.toContain("Console copied");
		expect(status.Panels[0]?.Text).toBe("Console copied");
		severity.Input("");
		expect(output.Value).toContain("InvalidOperationException: broken");
		expect(output.Value).toContain("Faulty.Update()");
		expect(output.Value).toContain("Player.cs:line 14");
		expect(output.Value).toContain("(x2)");
	} finally {
		first.unmount();
		vi.unstubAllGlobals();
	}
});

it("clears a grouped stack and does not restore it on Stop", async () => {
	const message = "[C#] Mover on \"Cart\": InvalidOperationException: broken"
		+ " at Faulty.Update() in C:/Games/Moon/Source/Player.cs:line 14";
	const error = ProjectLogConsoleLine(Record(1, "Error", "Runtime", message));
	vi.stubGlobal("cse", {
		projects: {
			ReadProjectLogs: async () => ({
				server: 1,
				records: [
					Record(1, "Error", "Runtime", message),
					Record(2, "Error", "Runtime", message),
				],
			}),
		},
	});
	const first = await Open();
	try {
		const severity = first.doc.Controller<CSTextBoxController>("ConsoleSeverity");
		const output = first.doc.Controller<CSTextBoxController>("PageConsole");
		first.form.ToggleConsole();
		first.form.ShowProject("Moon", [], [], "C:/Games/Moon/Moon.cseproject");
		await flushPromises();
		severity.Input("error");
		expect(output.Value).toBe(`${error} (x2)`);
		first.doc.Controller<{ PerformClick(): void }>("ClearConsole").PerformClick();
		expect(output.Value).toBe("");
		first.form.Stop();
		await flushPromises();
		await new Promise((resolve) => setTimeout(resolve, 600));
		expect(output.Value).not.toContain("InvalidOperationException");
		expect(output.Value).not.toContain("Faulty.Update()");
		expect(output.Value).not.toContain("Player.cs:line 14");
		expect(output.Value).not.toContain("(x2)");
	} finally {
		first.unmount();
		vi.unstubAllGlobals();
	}
});

it("filters a grouped stack by category without dropping it", async () => {
	const message = "[C#] Mover on \"Cart\": InvalidOperationException: broken"
		+ " at Faulty.Update() in C:/Games/Moon/Source/Player.cs:line 14";
	const error = ProjectLogConsoleLine(Record(2, "Error", "Runtime", message));
	const info = ProjectLogConsoleLine(Record(1, "Info", "Server", "Project server ready"));
	vi.stubGlobal("cse", {
		projects: {
			ReadProjectLogs: async () => ({
				server: 1,
				records: [
					Record(1, "Info", "Server", "Project server ready"),
					Record(2, "Error", "Runtime", message),
					Record(3, "Error", "Runtime", message),
				],
			}),
		},
	});
	const first = await Open();
	try {
		const category = first.doc.Controller<CSTextBoxController>("ConsoleCategory");
		const output = first.doc.Controller<CSTextBoxController>("PageConsole");
		first.form.ToggleConsole();
		first.form.ShowProject("Moon", [], [], "C:/Games/Moon/Moon.cseproject");
		await flushPromises();
		category.Input("runtime");
		expect(output.Value).toBe(`${error} (x2)`);
		expect(output.Value).toContain("Faulty.Update()");
		expect(output.Value).toContain("Player.cs:line 14");
		category.Input("server");
		expect(output.Value).toBe(info);
		expect(output.Value).not.toContain("InvalidOperationException");
		category.Input("");
		expect(output.Value).toContain("InvalidOperationException: broken");
		expect(output.Value).toContain("Faulty.Update()");
		expect(output.Value).toContain("Player.cs:line 14");
		expect(output.Value).toContain("(x2)");
	} finally {
		first.unmount();
		vi.unstubAllGlobals();
	}
});
