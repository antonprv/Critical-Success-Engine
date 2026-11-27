// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { flushPromises } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Severity } from "@cse/cstables";
import { Application, ProgramLook, StartProgram, type ProgramNative } from "@cse/program";
import { MemoryFileSystem, ViewMode, type ProjectFilesApi } from "@cse/solution";
import {
	MessageBoxResult, NodeRect, ParseLayout,
	type ButtonController, type ComboBoxController, type DataGridController, type LayoutNode, type ListViewController, type MenuController, type StatusBarController, type CSUiDocument, type UiManifest,
} from "@cse/ui";
import { CSTablesRuntime } from "../Source/Generated/CSTables";
import { LoneFile, ERowFilter, TableEditorForm, Themes } from "../Source/TableEditorForm";

const Content = join(__dirname, "../Content/UI");
const Manifest = JSON.parse(readFileSync(join(Content, "Ui.manifest.json"), "utf8")) as UiManifest;
const Documents = Object.fromEntries(Manifest.Documents.map((d) => [d.Path, readFileSync(join(Content, d.Path), "utf8")]));
const TableEditorLayout = ParseLayout(Documents["TableEditor.ui.json"]!);

function FindLayoutNode(root: LayoutNode, name: string): LayoutNode | null {
	if (root.Name === name) return root;
	for (const child of root.Children ?? []) {
		const found = FindLayoutNode(child, name);
		if (found) return found;
	}
	return null;
}

const Base = "# The main menu.\nMenuTitle = Главное меню\nGreeting = Привет, {name}!\n";
const English = "MenuTitle = Main menu\n";

/** Project folders on a pretend disk, as the main process grants them (by absolute folder). */
/** Settings kept in memory (what SettingsStorage loads at start, then single writes). */
class MemoryBackend {
	public readonly Name = "Memory";
	public constructor(private readonly _start: Record<string, unknown> = {}) {}
	public async Load(): Promise<Record<string, never>> { return { ...this._start } as Record<string, never>; }
	public async Write(): Promise<void> { /* kept by the storage */ }
	public async Remove(): Promise<void> { /* kept by the storage */ }
}

class Disk implements ProjectFilesApi {
	public readonly Folders = new Map<string, MemoryFileSystem>();
	public Of(folder: string): MemoryFileSystem { return this.Folders.get(folder)!; }
	public List(folder: string) { return this.Of(folder).List(); }
	public CreateFolder(folder: string, path: string) { return this.Of(folder).CreateFolder(path); }
	public Move(folder: string, from: string, to: string) { return this.Of(folder).Move(from, to); }
	public Copy(folder: string, from: string, to: string) { return this.Of(folder).Copy(from, to); }
	public Delete(folder: string, path: string) { return this.Of(folder).Delete(path); }
	public ReadText(folder: string, path: string) { return this.Of(folder).ReadText(path); }
	public WriteText(folder: string, path: string, text: string) { return this.Of(folder).WriteText(path, text); }
	public Watch(folder: string, changed: () => void) { return this.Of(folder).Watch(changed); }
}

class Probe extends TableEditorForm {
	public static Last: Probe;
	public static Answer = MessageBoxResult.Yes;
	public Asked: string[] = [];
	public override OnConstruct(): void {
		Probe.Last = this;
		super.OnConstruct();
	}

	protected override MessageBox(text: string): Promise<MessageBoxResult> {
		this.Asked.push(text);
		return Promise.resolve(Probe.Answer);
	}
}

interface Opened {
	form: Probe;
	doc: CSUiDocument;
	disk: Disk;
	native: ProgramNative & Record<"OpenDialog" | "SetTitle" | "StartFiles" | "OnOpenFiles" | "ProjectOf" | "ReadText" | "WriteText", ReturnType<typeof vi.fn>>;
	reopen: (files: string[]) => void;
	unmount: () => void;
}

async function Open(options: { start?: string[]; storage?: MemoryBackend; lone?: Record<string, string>; } = {}): Promise<Opened> {
	const disk = new Disk();
	disk.Folders.set("C:/Games/Starfall", new MemoryFileSystem({ "Starfall.cseproject": "{}", "Resources/UiNames.cstables": Base, "Resources/UiNames.en.cstables": English, "Notes.txt": "" }));
	disk.Folders.set("C:/Games/Other", new MemoryFileSystem({ "Other.cseproject": "{}", "Resources/Other.cstables": "X = x\n" }));
	const lone = options.lone ?? {};
	let reopen: (files: string[]) => void = () => undefined;
	const native = {
		Args: vi.fn(async () => []),
		StartFiles: vi.fn(async () => options.start ?? []),
		OpenDialog: vi.fn(async () => ["C:/Games/Starfall"]),
		SaveDialog: vi.fn(async () => null),
		ReadText: vi.fn(async (path: string) => lone[path]!),
		ReadBytes: vi.fn(async () => new Uint8Array()),
		WriteText: vi.fn(async (path: string, text: string) => { lone[path] = text; }),
		SetTitle: vi.fn(async () => undefined),
		OnOpenFiles: vi.fn((listener: (files: string[]) => void) => {
			reopen = listener;
			return () => undefined;
		}),
		ProjectOf: vi.fn(async (file: string) => [...disk.Folders.keys()].find((folder) => file.startsWith(`${folder}/`)) ?? null),
		Files: disk,
		Quit: vi.fn(async () => undefined),
	};
	const mount = document.createElement("div");
	document.body.append(mount);
	const app = await StartProgram(mount, {
		Name: "TableEditor", Manifest, Documents, Native: native, Storage: options.storage ?? new MemoryBackend(),
		Main: async () => { await Application.Run(Probe, "TableEditor"); },
	});
	await flushPromises();
	return { form: Probe.Last, doc: Application.Host.Manager.Get("TableEditor")!, disk, native: native as unknown as Opened["native"], reopen: (files) => reopen(files), unmount: () => app.unmount() };
}

const Grid = (doc: CSUiDocument) => doc.Controller<DataGridController>("Grid");
const Fire = (doc: CSUiDocument, name: string, event: string, ...args: unknown[]) => (doc.Controller<{ Events: { Emit(event: string, ...args: unknown[]): void; }; }>(name)).Events.Emit(event, ...args);
const Status = (doc: CSUiDocument, panel = 0) => doc.Controller<StatusBarController>("Status").Panels[panel]!.Text;
const Problems = (doc: CSUiDocument) => doc.Controller<ListViewController<{ text: string; }>>("Problems").Items.map((item) => item.text);
const Enabled = (doc: CSUiDocument, name: string) => doc.Controller<{ Enabled: boolean; }>(name).Enabled;
const Menu = (doc: CSUiDocument) => doc.Controller<MenuController>("Menu");

describe("the table editor's window", () => {
	it("tiles toolbar, columns, grid, and problems across the client area", () => {
		const tile = (name: string): LayoutNode => {
			const node = FindLayoutNode(TableEditorLayout.Root, name);
			expect(node).not.toBeNull();
			return node!;
		};
		for (const name of ["Files", "Grid", "Columns", "Editor", "ProblemsPane", "Problems"]) {
			const node = tile(name);
			expect(node.X).toBe(0);
			expect(node.Y).toBe(0);
			expect(node.AnchorX).toBe("stretch");
			expect(node.AnchorY).toBe("stretch");
			expect(node.Right).toBe(0);
			expect(node.Bottom).toBe(0);
		}
		const body = tile("Body");
		expect(body.Y).toBe(64);
		expect(body.Bottom).toBe(24);
		expect(tile("Menu").Height).toBe(28);
		expect(tile("Toolbar").Y).toBe(28);
		expect(tile("Toolbar").Height).toBe(36);
		const parent = 1200;
		expect(NodeRect(tile("Files"), parent * 0.24, 500).Left).toBe(0);
		expect(NodeRect(tile("Grid"), parent * 0.76, 400).Left).toBe(0);
	});

	it("draws the file tree beside the grid when the window opens", async () => {
		const { doc, unmount } = await Open();
		const mount = document.body.querySelector("div") as HTMLElement;
		mount.style.width = "1200px";
		mount.style.height = "760px";
		await flushPromises();
		const host = mount.getBoundingClientRect();
		const files = mount.querySelector<HTMLElement>('[data-name="Files"]')!;
		const grid = mount.querySelector<HTMLElement>('[data-name="Grid"]')!;
		expect(files.getBoundingClientRect().left).toBeCloseTo(host.left, 0);
		expect(grid.getBoundingClientRect().right).toBeCloseTo(host.right, 0);
		expect(grid.getBoundingClientRect().left).toBeGreaterThan(files.getBoundingClientRect().right - 4);
		expect(doc.Controller("Files")).toBeTruthy();
		unmount();
	});

	beforeEach(async () => {
		Probe.Answer = MessageBoxResult.Yes;
		await CSTablesRuntime.SetLanguage("en");
	});

	afterEach(() => {
		document.body.replaceChildren();
	});

	it("starts with no project: its texts, themes and languages, everything that needs a table off", async () => {
		const { doc, native, unmount } = await Open();
		expect(Status(doc)).toBe("Open a project or a table.");
		expect(Menu(doc).Find("save")!.Label).toBe("&Save");
		expect(Menu(doc).Find("save")!.Shortcut).toBe("Ctrl+S");
		expect(Menu(doc).Find("file")!.Label).toBe("&File");
		expect(Menu(doc).Find("theme")!.Items!.map((item) => item.Label)).toEqual(Themes.map((theme) => theme.Label));
		expect(Menu(doc).Find("language")!.Items!.map((item) => item.Label)).toEqual(["Русский", "English"]);
		expect(doc.Controller<ComboBoxController<ERowFilter>>("FilterBox").Options.map((o) => o.Label)).toEqual(["All rows", "Not translated", "With errors", "Changed"]);
		for (const name of ["SaveHotkey", "AccessBox", "CloseTabButton", "Grid", "UndoHotkey", "RedoHotkey"]) expect(Enabled(doc, name)).toBe(false);
		expect(Menu(doc).Find("save")!.Disabled).toBe(true);
		expect(Menu(doc).Find("undo")!.Disabled).toBe(true);
		expect(native.SetTitle).toHaveBeenLastCalledWith("Table Editor");
		// with nothing open: saving and closing do nothing, the panel modes have no model to switch
		doc.Controller<ButtonController>("SaveHotkey").SetEnabled(true);
		doc.Controller<ButtonController>("SaveHotkey").PerformClick();
		doc.Controller<ButtonController>("CloseTabButton").SetEnabled(true);
		doc.Controller<ButtonController>("CloseTabButton").PerformClick();
		Fire(doc, "Files", "expand-change", "s", true);
		await Probe.Last.SetMode(ViewMode.Files);
		await flushPromises();
		expect(Status(doc)).toBe("Open a project or a table.");
		unmount();
	});

	it("keeps the theme and the language the user chose; an unknown theme falls back to the first", async () => {
		const storage = new MemoryBackend();
		const first = await Open({ storage });
		const tailwind = Themes.findIndex((theme) => theme.Label === "Tailwind (light)");
		Menu(first.doc).Invoke(`theme-${tailwind}`);
		expect(ProgramLook().Kit).toBe("tailwind");
		expect(Application.Host.Settings.Get("TableEditor.Theme", "")).toBe("Tailwind (light)");
		expect(Menu(first.doc).Find("theme")!.Items!.find((item) => item.Id === `theme-${tailwind}`)!.Checked).toBe(true);
		Menu(first.doc).Invoke("lang-ru");
		await flushPromises();
		expect(CSTablesRuntime.Language).toBe("ru");
		expect(Application.Host.Settings.Get("TableEditor.Language", "")).toBe("ru");
		expect(Menu(first.doc).Find("save")!.Label).toBe("&Сохранить");
		expect(Menu(first.doc).Find("language")!.Items!.find((item) => item.Id === "lang-ru")!.Checked).toBe(true);
		first.unmount();

		await CSTablesRuntime.SetLanguage("en");
		const second = await Open({ storage: new MemoryBackend({ "TableEditor.Theme": 99 }) });
		expect(ProgramLook()).toEqual(Themes.find((theme) => theme.Label === "Bootstrap (dark)")!.Theme);
		second.unmount();
	});

	it("opens a project picked in the dialog: its files on the left, a table in a tab, its rows, its problems", async () => {
		const { form, doc, native, unmount } = await Open();
		native.OpenDialog.mockResolvedValueOnce([]);
		Menu(doc).Invoke("open-project");
		await flushPromises();
		expect(form.Root).toBeNull();
		Menu(doc).Invoke("open-project");
		await flushPromises();
		expect(form.Root).toBe("C:/Games/Starfall");
		expect(Status(doc)).toBe("Project: C:/Games/Starfall");
		expect(form.Solution!.Tree.Children.length).toBeGreaterThan(0);
		// a language changed with a project open keeps the status line
		Menu(doc).Invoke("lang-ru");
		await flushPromises();
		expect(Status(doc)).toBe("Project: C:/Games/Starfall");
		await CSTablesRuntime.SetLanguage("en");

		// a file that is not a table and a folder do nothing; a table opens
		Fire(doc, "Files", "activate", "f:Notes.txt");
		Fire(doc, "Files", "activate", "d:Resources");
		await flushPromises();
		expect(form.Session!.Current).toBeNull();
		Fire(doc, "Files", "activate", "f:Resources/UiNames.cstables");
		await flushPromises();
		expect(form.Session!.Current!.Path).toBe("Resources/UiNames.cstables");
		expect(Grid(doc).Rows.map((row) => row.Cells["Name"])).toEqual(["MenuTitle", "Greeting"]);
		for (const name of ["SaveHotkey", "AccessBox", "CloseTabButton", "Grid"]) expect(Enabled(doc, name)).toBe(true);
		expect(native.SetTitle).toHaveBeenLastCalledWith("Resources/UiNames.cstables - Table Editor");
		// the English table lacks Greeting: a warning without a line
		expect(Problems(doc)).toContainEqual(expect.stringMatching(/^⚠ CST020 Resources\/UiNames\.en\.cstables: Greeting is not translated/));

		Fire(doc, "Files", "expand-change", "d:Resources", true);
		await flushPromises();
		expect(form.Solution!.Data.Expanded[form.Solution!.Mode]).toContain("d:Resources");
		await form.SetMode(ViewMode.Files);
		expect(form.Solution!.Mode).toBe(ViewMode.Files);
		unmount();
	});

	it("edits the grid: cells, new rows, deletes, pastes, undo and redo; what can't be done is told, not thrown", async () => {
		const { form, doc, native, unmount } = await Open();
		await form.OpenProject("C:/Games/Starfall");
		await form.OpenTable("Resources/UiNames.cstables");
		Fire(doc, "Grid", "cell-edit", "MenuTitle", "Value", "Меню");
		expect(form.Session!.Current!.Dirty).toBe(true);
		expect(native.SetTitle).toHaveBeenLastCalledWith("Resources/UiNames.cstables * - Table Editor");
		expect(doc.Controller<ComboBoxController<string>>("TabsBox").Options[0]!.Label).toBe("Resources/UiNames.cstables *");
		expect(Status(doc, 1)).toBe("Changed");
		expect(Enabled(doc, "UndoHotkey")).toBe(true);
		expect(Menu(doc).Find("undo")!.Disabled).toBe(false);
		Fire(doc, "Grid", "row-add", "Name", "Farewell");
		expect(Grid(doc).Rows.map((row) => row.Cells["Name"])).toContain("Farewell");
		Fire(doc, "Grid", "delete-rows", ["Farewell"]);
		expect(Grid(doc).Rows.map((row) => row.Cells["Name"])).not.toContain("Farewell");
		Fire(doc, "Grid", "paste", "Bye\tПока", "Greeting", "Name");
		expect(Grid(doc).Rows.map((row) => row.Cells["Name"])).toContain("Bye");
		Fire(doc, "Grid", "undo");
		expect(Grid(doc).Rows.map((row) => row.Cells["Name"])).not.toContain("Bye");
		Fire(doc, "Grid", "redo");
		expect(Grid(doc).Rows.map((row) => row.Cells["Name"])).toContain("Bye");
		Menu(doc).Invoke("undo");
		expect(Enabled(doc, "RedoHotkey")).toBe(true);
		doc.Controller<ButtonController>("UndoHotkey").PerformClick();
		doc.Controller<ButtonController>("RedoHotkey").PerformClick();
		Menu(doc).Invoke("redo");
		Menu(doc).Items.push({ Id: "nope", Label: "Nope" });
		Menu(doc).Invoke("nope");
		Fire(doc, "Grid", "cell-edit", "MenuTitle", "Name", "2bad");
		expect(Status(doc)).toMatch(/not a key/);
		Fire(doc, "AccessBox", "change", 1, "internal");
		expect(form.Session!.Access).toBe("internal");
		unmount();
	});

	it("filters and searches the rows", async () => {
		const { form, doc, unmount } = await Open();
		await form.OpenProject("C:/Games/Starfall");
		await form.OpenTable("Resources/UiNames.cstables");
		const grid = Grid(doc);
		const rows = [
			{ Id: "a", Cells: { Name: "a", Value: "" } },
			{ Id: "b", Cells: { Name: "b" } },
			{ Id: "c", Cells: { Name: "c", Value: "c" }, Error: true },
			{ Id: "d", Cells: { Name: "d", Value: "d" }, Warning: true },
			{ Id: "e", Cells: { Name: "e", Value: "e" }, Modified: true },
		];
		const visible = (filter: ERowFilter) => {
			Fire(doc, "FilterBox", "change", filter, filter);
			grid.SetRows(rows);
			return grid.VisibleRows.map((row) => row.Id).filter((id) => id !== "$new");
		};
		expect(visible(ERowFilter.Untranslated)).toEqual(["a", "b"]);
		expect(visible(ERowFilter.Errors)).toEqual(["c", "d"]);
		expect(visible(ERowFilter.Changed)).toEqual(["e"]);
		expect(visible(ERowFilter.All)).toEqual(["a", "b", "c", "d", "e"]);
		Fire(doc, "SearchBox", "change", "e");
		expect(grid.Filter).toBe("e");
		unmount();
	});

	it("switches tabs and closes them, asking about unsaved edits", async () => {
		const { form, doc, unmount } = await Open();
		await form.OpenProject("C:/Games/Starfall");
		await form.OpenTable("Resources/UiNames.cstables");
		Fire(doc, "TabsBox", "change", 1, "Resources/UiNames.en.cstables");
		await flushPromises();
		expect(form.Session!.Current!.Path).toBe("Resources/UiNames.en.cstables");
		Fire(doc, "Grid", "cell-edit", "MenuTitle", "Value", "Menu");
		Probe.Answer = MessageBoxResult.No;
		doc.Controller<ButtonController>("CloseTabButton").PerformClick();
		await flushPromises();
		expect(form.Asked).toEqual(["Resources/UiNames.en.cstables has unsaved edits. Close without saving?"]);
		expect(form.Session!.Open).toHaveLength(2);
		Probe.Answer = MessageBoxResult.Yes;
		await form.CloseTab();
		expect(form.Session!.Open.map((t) => t.Path)).toEqual(["Resources/UiNames.cstables"]);
		await form.CloseTab();
		expect(form.Session!.Open).toEqual([]);
		expect(form.Asked).toHaveLength(2);
		Fire(doc, "TabsBox", "change", 9, "Resources/Nope.cstables");
		await flushPromises();
		expect(Status(doc)).not.toBe("");
		unmount();
	});

	it("saves: the tables and the generated code; says how many problems are left", async () => {
		const { form, doc, disk, unmount } = await Open();
		await form.OpenProject("C:/Games/Starfall");
		await form.OpenTable("Resources/UiNames.cstables");
		Fire(doc, "Grid", "cell-edit", "MenuTitle", "Value", "Меню");
		Menu(doc).Invoke("save");
		await flushPromises();
		expect(await disk.Of("C:/Games/Starfall").ReadText("Resources/UiNames.cstables")).toContain("MenuTitle = Меню");
		expect(Status(doc)).toBe("Saved, 1 problem");
		// nothing left to complain about
		await disk.Of("C:/Games/Starfall").WriteText("Resources/UiNames.en.cstables", "MenuTitle = Menu\nGreeting = Hi, {name}!\n");
		await form.OnDiskChanged();
		await form.Save();
		expect(Status(doc)).toBe("Saved: C:/Games/Starfall");
		form.Root = null;
		await form.Save();
		expect(Status(doc)).toBe("Saved: ");
		unmount();
	});

	it("shows a problem: its table open, its row picked; an error says it is one", async () => {
		const { form, doc, disk, unmount } = await Open();
		await disk.Of("C:/Games/Starfall").WriteText("Resources/UiNames.cstables", "MenuTitle = Меню\nMenuTitle = Again\n");
		await form.OpenProject("C:/Games/Starfall");
		const index = form.Problems.findIndex((p) => p.Severity === Severity.Error);
		expect(Problems(doc)[index]).toMatch(/^✖ \w+ Resources\/UiNames\.cstables\(2\): /);
		Fire(doc, "Problems", "activate", index);
		await flushPromises();
		expect(form.Session!.Current!.Path).toBe("Resources/UiNames.cstables");
		expect(Grid(doc).Selected.length).toBe(1);
		// a problem with no line (a whole file) only opens its table
		const select = vi.spyOn(Grid(doc), "Reveal");
		await form.GoTo({ Severity: Severity.Warning, Code: "CST020", File: "Resources/UiNames.en.cstables", Line: 0, Message: "" });
		expect(form.Session!.Current!.Path).toBe("Resources/UiNames.en.cstables");
		expect(select).not.toHaveBeenCalled();
		unmount();
	});

	it("follows the disk: a table changed outside while edited here asks which wins", async () => {
		const { form, doc, disk, unmount } = await Open();
		await form.OpenProject("C:/Games/Starfall");
		await form.OpenTable("Resources/UiNames.cstables");
		await form.OpenTable("Resources/UiNames.en.cstables");
		Fire(doc, "Grid", "cell-edit", "MenuTitle", "Value", "Menu!");
		Fire(doc, "TabsBox", "change", 0, "Resources/UiNames.cstables");
		await flushPromises();
		Fire(doc, "Grid", "cell-edit", "MenuTitle", "Value", "Меню!");
		const files = disk.Of("C:/Games/Starfall");
		// both edited here and changed outside: the first is reloaded (yes), the second kept (no)
		const answers = [MessageBoxResult.Yes, MessageBoxResult.No];
		vi.spyOn(form as unknown as { MessageBox: () => Promise<MessageBoxResult>; }, "MessageBox").mockImplementation(async () => answers.shift()!);
		files.External((f) => {
			f.Put("Resources/UiNames.cstables", "MenuTitle = С диска\n");
			f.Put("Resources/UiNames.en.cstables", "MenuTitle = From disk\n");
		});
		await flushPromises();
		const [base, english] = form.Session!.Open;
		expect([base!.Conflict, english!.Conflict]).toEqual([false, false]);
		expect([base!.Text, english!.Text].filter((text) => text.includes("disk") || text.includes("диска"))).toHaveLength(1);
		// a table that disappeared while edited here is kept as it is
		files.External((f) => f.Remove("Resources/UiNames.cstables"));
		await flushPromises();
		expect(form.Session!.Open.every((t) => !t.Conflict)).toBe(true);
		Probe.Last.OnClosed();
		unmount();
	});

	it("opens a table double-clicked in the file manager: with its project, or alone", async () => {
		const lone = { "D:/Loose/Alone.cstables": "Hello = Привет\n" };
		const { form, doc, native, reopen, unmount } = await Open({ start: ["C:/Games/Starfall/readme.md", "C:/Games/Starfall/Resources/UiNames.en.cstables"], lone });
		expect(form.Root).toBe("C:/Games/Starfall");
		expect(form.Session!.Current!.Path).toBe("Resources/UiNames.en.cstables");
		// a second launch with a table of the same project: no new project
		const open = vi.spyOn(form, "OpenProject");
		reopen(["C:/Games/Starfall/Resources/UiNames.cstables"]);
		await flushPromises();
		expect(open).not.toHaveBeenCalled();
		expect(form.Session!.Current!.Path).toBe("Resources/UiNames.cstables");
		reopen(["C:/notes.txt"]);
		await flushPromises();
		expect(form.Root).toBe("C:/Games/Starfall");
		// another project's table
		reopen(["C:/Games/Other/Resources/Other.cstables"]);
		await flushPromises();
		expect(form.Root).toBe("C:/Games/Other");
		// a table in no project: it alone, saved back to where it is
		reopen(["D:/Loose/Alone.cstables"]);
		await flushPromises();
		expect(form.Root).toBe("D:/Loose");
		expect(form.Session!.Current!.Path).toBe("Alone.cstables");
		expect(Status(doc)).toBe("Project: C:/Games/Other");
		Fire(doc, "Grid", "cell-edit", "Hello", "Value", "Здравствуй");
		await form.Save();
		expect(native.WriteText).toHaveBeenCalledWith("D:/Loose/Alone.cstables", expect.stringContaining("Hello = Здравствуй"));
		// the tree shows no file the editor could not reveal
		vi.spyOn(form.Solution!, "Reveal").mockResolvedValueOnce(null);
		await form.OpenTable("Alone.cstables");
		unmount();
	});

	it("starts without a table in its command line", async () => {
		const { form, unmount } = await Open({ start: ["C:/somewhere/readme.md"] });
		expect(form.Root).toBeNull();
		unmount();
	});

	it("tells in the status line what went wrong in the file panel", async () => {
		const { form, doc, unmount } = await Open();
		await form.OpenProject("C:/Games/Starfall");
		Fire(doc, "Files", "rename", "f:Notes.txt", "Notes2.txt");
		await flushPromises();
		expect(await form.Session!.Refresh().then(() => form.Solution!.Tree.Children.length)).toBeGreaterThan(0);
		Fire(doc, "Files", "move", ["f:Notes2.txt"], "d:Resources");
		await flushPromises();
		Fire(doc, "Files", "rename", "f:Missing.txt", "X.txt");
		await flushPromises();
		expect(Status(doc)).not.toBe("Project: C:/Games/Starfall");
		unmount();
	});
});

describe("a table opened on its own", () => {
	it("is the only file of its folder: read and written through the dialogs' grant, nothing else", async () => {
		const texts: Record<string, string> = { "D:/A.cstables": "X = x" };
		const native = { ReadText: vi.fn(async (path: string) => texts[path]!), WriteText: vi.fn(async (path: string, text: string) => { texts[path] = text; }) } as unknown as ProgramNative;
		const files = new LoneFile(native, "D:/A.cstables", "A.cstables");
		expect(await files.List()).toEqual([{ Path: "A.cstables", Folder: false }]);
		expect(await files.ReadText("A.cstables")).toBe("X = x");
		expect(await files.ReadText("A.uisolution")).toBeNull();
		await files.WriteText("A.cstables", "Y = y");
		expect(texts["D:/A.cstables"]).toBe("Y = y");
		// the file panel's own file: kept while open, never on disk
		await files.WriteText("A.uisolution", "{}");
		expect(await files.ReadText("A.uisolution")).toBe("{}");
		expect(Object.keys(texts)).toEqual(["D:/A.cstables"]);
		await expect(files.CreateFolder()).rejects.toThrow(/no project/);
		await expect(files.Move()).rejects.toThrow(/no project/);
		await expect(files.Copy()).rejects.toThrow(/no project/);
		await expect(files.Delete()).rejects.toThrow(/no project/);
		files.Watch()();
	});
});
