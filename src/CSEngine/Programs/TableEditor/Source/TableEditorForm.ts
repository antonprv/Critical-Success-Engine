// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ETableAccess, Accesses, ETableSeverity, CSTableDocument, TableExtension, type FTableDiagnostic } from "@cse/cstables";
import { CSProgramForm, SetProgramTheme, type IProgramNative, type FProgramTheme } from "@cse/program";
import { CSBridgeFileSystem, CSSolutionModel, ESolutionViewMode, type FSolutionFileEntry, type IProjectFileSystem } from "@cse/solution";
import {
	EMessageBoxButtons, EMessageBoxResult, ToolThemeIndex, ToolThemes,
	type CSComboBoxController, type CSDataGridController, type FDataGridRow, type CSListViewController, type CSMenuController, type FMenuItem,
	type CSSolutionTreeController, type CSStatusBarController,
} from "@cse/ui";
import { CSTables, CSTablesRuntime } from "./Generated/CSTables";
import { RowId, CSTableError, CSTableSession, type FTableColumn } from "./TableSession";

/** The grid's filters, as the editor's list offers them. */
export const enum ERowFilter {
	All = 0,
	Untranslated = 1,
	Errors = 2,
	Changed = 3,
}

/** @deprecated Use ERowFilter. */
export { ERowFilter as RowFilter };

const Filters: Record<ERowFilter, ((row: FDataGridRow) => boolean) | null> = {
	[ERowFilter.All]: null,
	[ERowFilter.Untranslated]: (row) => (row.Cells["Value"] ?? "").trim() === "",
	[ERowFilter.Errors]: (row) => row.Error === true || row.Warning === true,
	[ERowFilter.Changed]: (row) => row.Modified === true,
};

export const Themes: { Label: string; Theme: FProgramTheme; }[] = ToolThemes.map((theme) => ({
	Label: theme.Label,
	Theme: { Kit: theme.Kit, Theme: theme.Theme, Tailwind: theme.Tailwind },
}));

const IsTable = (path: string): boolean => path.toLowerCase().endsWith(TableExtension);
const Folder = (path: string): string => path.replace(/[\\/][^\\/]*$/, "");
const Relative = (root: string, path: string): string => path.slice(root.length).replace(/^[\\/]+/, "").replace(/\\/g, "/");

/**
 * One file the editor was opened with, outside any project: its folder holds only it. What else the editor writes
 * there (the file panel's .uisolution) is kept in memory while it is open.
 */
export class CSLoneFile implements IProjectFileSystem {
	private readonly _kept = new Map<string, string>();
	public constructor(private readonly _native: IProgramNative, private readonly _path: string, private readonly _name: string) {}
	public async List(): Promise<FSolutionFileEntry[]> { return [{ Path: this._name, Folder: false }]; }
	public async ReadText(path: string): Promise<string | null> { return path === this._name ? this._native.ReadText(this._path) : this._kept.get(path) ?? null; }
	public async WriteText(path: string, text: string): Promise<void> {
		if (path === this._name) await this._native.WriteText(this._path, text);
		else this._kept.set(path, text);
	}

	public async CreateFolder(): Promise<void> { throw new CSTableError("A table opened on its own has no project"); }
	public async Move(): Promise<void> { throw new CSTableError("A table opened on its own has no project"); }
	public async Copy(): Promise<void> { throw new CSTableError("A table opened on its own has no project"); }
	public async Delete(): Promise<void> { throw new CSTableError("A table opened on its own has no project"); }
	public Watch(): () => void { return () => undefined; }
}

/**
 * The table editor's window (Content/UI/TableEditor.ui.json), as Visual Studio's resource editor with Solution
 * Explorer beside it: the project's files on the left (both modes, the .uisolution), the open tables in tabs and the
 * grid on the right, the problems below, the toolbar on top.
 */
export class CSTableEditorForm extends CSProgramForm {
	public Session: CSTableSession | null = null;
	public Solution: CSSolutionModel | null = null;
	/** The project's folder (absolute), or the lone table's. */
	public Root: string | null = null;
	public Problems: FTableDiagnostic[] = [];
	private _unwatch: () => void = () => undefined;

	private get Menu(): CSMenuController { return this.Widget<CSMenuController>("Menu"); }

	public override OnConstruct(): void {
		for (const name of ["SaveHotkey", "UndoHotkey", "RedoHotkey"]) this.Widget<{ SetVisible(visible: boolean): void; }>(name).SetVisible(false);
		const theme = ToolThemeIndex(this.Settings.Get("TableEditor.Theme", Themes.find((item) => item.Label === "Bootstrap (dark)")!.Label));
		SetProgramTheme(Themes[theme]!.Theme);
		this.BuildMenuInternal(theme);
		const access = this.Widget<CSComboBoxController<ETableAccess>>("AccessBox");
		access.Options.splice(0, access.Options.length, ...Accesses.map((a) => ({ Value: a, Label: a })));
		this.On("Menu", "invoke", (item) => this.OnMenuInternal(item as FMenuItem));
		this.On("SaveHotkey", "click", () => void this.GuardInternal(() => this.Save()));
		this.On("UndoHotkey", "click", () => this.StepInternal(() => this.Session!.Undo()));
		this.On("RedoHotkey", "click", () => this.StepInternal(() => this.Session!.Redo()));
		this.On("AccessBox", "change", (_index, value) => this.StepInternal(() => this.Session!.SetAccess(value as ETableAccess)));
		this.On("FilterBox", "change", (_index, value) => this.Grid.SetRowFilter(Filters[value as ERowFilter]));
		this.On("SearchBox", "change", (text) => this.Grid.SetFilter(String(text)));
		this.On("TabsBox", "change", (_index, path) => void this.GuardInternal(() => this.OpenTable(path as string)));
		this.On("CloseTabButton", "click", () => void this.GuardInternal(() => this.CloseTab()));
		this.On("Files", "activate", (id) => {
			const path = String(id).slice(2);
			if (String(id).startsWith("f:") && IsTable(path)) void this.GuardInternal(() => this.OpenTable(path));
		});
		this.On("Files", "expand-change", (id, open) => void this.Solution?.SetExpanded(id as string, open as boolean));
		this.On("Files", "rename", (id, name) => void this.GuardInternal(async () => { await this.Solution!.Rename(id as string, name as string); }));
		this.On("Files", "move", (ids, target) => void this.GuardInternal(() => this.Solution!.Move(ids as string[], target as string)));
		this.On("Grid", "cell-edit", (id, key, value) => this.StepInternal(() => this.Session!.Edit(id as string, key as FTableColumn, value as string)));
		this.On("Grid", "row-add", (key, value) => this.StepInternal(() => this.Session!.Add(key as FTableColumn, value as string)));
		this.On("Grid", "delete-rows", (ids) => this.StepInternal(() => this.Session!.Delete(ids as string[])));
		this.On("Grid", "paste", (text, id, key) => this.StepInternal(() => this.Session!.Paste(text as string, id as string, key as FTableColumn, this.Grid.VisibleRows.map((row) => row.Id))));
		this.On("Grid", "undo", () => this.StepInternal(() => this.Session!.Undo()));
		this.On("Grid", "redo", () => this.StepInternal(() => this.Session!.Redo()));
		this.On("Problems", "activate", (index) => void this.GuardInternal(() => this.GoTo(this.Problems[index as number]!)));
		this.ShowTextsInternal();
		this.Update();
	}

	public override OnShown(): void {
		void this.GuardInternal(async () => {
			const files = (await this.Native.StartFiles()).filter(IsTable);
			if (files[0] !== undefined) await this.OpenFile(files[0]);
		});
		this.Native.OnOpenFiles((files) => {
			const table = files.find(IsTable);
			if (table !== undefined) void this.GuardInternal(() => this.OpenFile(table));
		});
	}

	public override OnClosed(): void {
		this._unwatch();
	}

	private get Grid(): CSDataGridController { return this.Widget<CSDataGridController>("Grid"); }

	/** File, Edit, Theme and Language: the same names and shortcuts as the other tools. */
	private BuildMenuInternal(theme: number): void {
		const e = CSTables.Editor;
		this.Menu.Items.splice(0, this.Menu.Items.length,
			{ Id: "file", Label: "&File", Items: [
				{ Id: "open-project", Label: this.MarkedInternal(e.OpenProject) },
				{ Id: "save", Label: this.MarkedInternal(e.Save), Shortcut: "Ctrl+S" },
			] },
			{ Id: "edit", Label: "&Edit", Items: [
				{ Id: "undo", Label: this.MarkedInternal(e.Undo), Shortcut: "Ctrl+Z" },
				{ Id: "redo", Label: this.MarkedInternal(e.Redo), Shortcut: "Ctrl+Y" },
			] },
			{ Id: "theme", Label: "&Theme", Items: Themes.map((entry, index) => ({ Id: `theme-${index}`, Label: entry.Label, Checkable: true, Checked: index === theme })) },
			{ Id: "language", Label: "&Language", Items: CSTablesRuntime.Languages.map((code) => ({ Id: `lang-${code}`, Label: code === "ru" ? "Русский" : "English", Checkable: true, Checked: code === CSTablesRuntime.Language })) },
		);
	}

	private MarkedInternal(text: string): string {
		return `&${text}`;
	}

	private OnMenuInternal(item: FMenuItem): void {
		if (item.Id === "open-project") { void this.GuardInternal(() => this.PickProject()); return; }
		if (item.Id === "save") { void this.GuardInternal(() => this.Save()); return; }
		if (item.Id === "undo") { this.StepInternal(() => this.Session!.Undo()); return; }
		if (item.Id === "redo") { this.StepInternal(() => this.Session!.Redo()); return; }
		if (item.Id.startsWith("theme-")) {
			const index = Number(item.Id.slice("theme-".length));
			SetProgramTheme(Themes[index]!.Theme);
			this.Settings.Set("TableEditor.Theme", Themes[index]!.Label);
			for (const entry of this.Menu.Find("theme")!.Items!) entry.Checked = entry.Id === item.Id;
			return;
		}
		if (item.Id.startsWith("lang-")) {
			const code = item.Id.slice("lang-".length);
			void CSTablesRuntime.SetLanguage(code).then(() => {
				this.Settings.Set("TableEditor.Language", code);
				this.ShowTextsInternal();
				for (const entry of this.Menu.Find("language")!.Items!) entry.Checked = entry.Id === `lang-${code}`;
			});
		}
	}

	//#region opening

	/** "Open project...": a folder picked in the system's dialog. */
	public async PickProject(): Promise<void> {
		const [folder] = await this.Native.OpenDialog({ Folder: true, Title: CSTables.Editor.OpenProject });
		if (folder !== undefined) await this.OpenProject(folder);
	}

	/** A project's folder (granted): its files, its tables, its Solution Explorer. */
	public async OpenProject(folder: string): Promise<void> {
		this._unwatch();
		const files = new CSBridgeFileSystem(this.Native.Files, folder);
		await this.StartInternal(folder, files, folder.split(/[\\/]/).pop()!);
		this._unwatch = files.Watch(() => void this.GuardInternal(() => this.OnDiskChanged()));
		this.StatusInternal(CSTables.Editor.Opened({ path: folder }));
	}

	/**
	 * A table double-clicked in the system's file manager (or given by a second launch): its project is found up its
	 * folders and opened with it, the table in a tab; with no project, the table alone.
	 */
	public async OpenFile(path: string): Promise<void> {
		const project = await this.Native.ProjectOf(path);
		if (project === null) {
			this._unwatch();
			const name = path.split(/[\\/]/).pop()!;
			await this.StartInternal(Folder(path), new CSLoneFile(this.Native, path, name), name);
			await this.OpenTable(name);
			return;
		}
		if (this.Root !== project) await this.OpenProject(project);
		await this.OpenTable(Relative(project, path));
	}

	private async StartInternal(root: string, files: IProjectFileSystem, name: string): Promise<void> {
		this.Root = root;
		this.Session = new CSTableSession({ Files: files, Generate: !(files instanceof CSLoneFile) });
		await this.Session.Refresh();
		this.Solution?.Dispose();
		this.Solution = await CSSolutionModel.Open({ Files: files, SolutionPath: `${name}.uisolution`, ProjectName: name, FolderName: name });
		this.Solution.OnChanged(() => this.ShowTreeInternal());
		this.ShowTreeInternal();
		this.Update();
	}

	public async OpenTable(path: string): Promise<void> {
		await this.Session!.OpenTable(path);
		this.Update();
		const id = await this.Solution?.Reveal(path);
		if (id) this.Widget<CSSolutionTreeController>("Files").Reveal(id);
	}

	/** Closes the current tab, asking first when it has unsaved edits. */
	public async CloseTab(): Promise<void> {
		const table = this.Session?.Current;
		if (!table) return;
		if (table.Dirty && await this.MessageBox(CSTables.Editor.UnsavedClose({ path: table.Path }), CSTables.Editor.Title, EMessageBoxButtons.YesNo) !== EMessageBoxResult.Yes) return;
		this.Session!.Close(table.Path);
		this.Update();
	}

	//#endregion

	/** Saves every changed table and generates the code again; the problems found are listed. */
	public async Save(): Promise<void> {
		if (!this.Session) return;
		await this.Session.Save();
		this.Update();
		const errors = this.Problems.filter((p) => p.Severity === ETableSeverity.Error).length;
		this.StatusInternal(errors === 0 && this.Problems.length === 0 ? CSTables.Editor.Saved({ path: this.Root ?? "" }) : CSTables.Editor.SavedProblems(this.Problems.length));
	}

	/** Changes on disk: the tables listed and read again; a table changed outside while edited here asks which wins. */
	public async OnDiskChanged(): Promise<void> {
		await this.Session!.Refresh();
		for (const table of this.Session!.Open.filter((t) => t.Conflict)) {
			const text = await this.Native.Files.ReadText(this.Root!, table.Path);
			if (text !== null && await this.MessageBox(CSTables.Editor.ChangedOutside({ path: table.Path }), CSTables.Editor.Title, EMessageBoxButtons.YesNo) === EMessageBoxResult.Yes) table.Reload(text);
			else table.Conflict = false;
		}
		this.Update();
	}

	/** Shows a problem: its table open, its row selected. */
	public async GoTo(problem: FTableDiagnostic): Promise<void> {
		await this.OpenTable(problem.File);
		const entry = CSTableDocument.Parse(this.Session!.Current!.Text).Entries.find((e) => e.Line === problem.Line);
		if (entry) this.Grid.Reveal(RowId(entry.Key, entry.Plural));
	}

	//#region the view

	/** Every widget as the session is now: the grid, the tabs, the access, the problems, the buttons, the title. */
	public Update(): void {
		const session = this.Session;
		this.Problems = session?.Check() ?? [];
		this.Grid.SetRows(session?.Rows(this.Problems) ?? []);
		const tabs = this.Widget<CSComboBoxController<string>>("TabsBox");
		tabs.Options.splice(0, tabs.Options.length, ...(session?.Open ?? []).map((t) => ({ Value: t.Path, Label: t.Dirty ? `${t.Path} *` : t.Path })));
		const current = session?.Current ?? null;
		if (current) tabs.Choose(session!.Open.indexOf(current));
		const access = this.Widget<CSComboBoxController<ETableAccess>>("AccessBox");
		if (current) access.Choose(Accesses.indexOf(session!.Access));
		this.Widget<CSListViewController<{ text: string; }>>("Problems").SetItems(this.Problems.map((p) => ({ text: `${p.Severity === ETableSeverity.Error ? "✖" : "⚠"} ${p.Code} ${p.File}${p.Line > 0 ? `(${p.Line})` : ""}: ${p.Message}` })));
		for (const name of ["SaveHotkey", "AccessBox", "CloseTabButton", "Grid"]) this.Widget<{ SetEnabled(enabled: boolean): void; }>(name).SetEnabled(current !== null);
		this.Widget<{ SetEnabled(enabled: boolean): void; }>("UndoHotkey").SetEnabled(current?.CanUndo === true);
		this.Widget<{ SetEnabled(enabled: boolean): void; }>("RedoHotkey").SetEnabled(current?.CanRedo === true);
		this.Menu.Find("save")!.Disabled = current === null;
		this.Menu.Find("undo")!.Disabled = !(current?.CanUndo === true);
		this.Menu.Find("redo")!.Disabled = !(current?.CanRedo === true);
		this.Widget<CSStatusBarController>("Status").SetText(1, current?.Dirty ? CSTables.Editor.Changed : "");
		void this.Native.SetTitle(current ? `${current.Path}${current.Dirty ? " *" : ""} - ${CSTables.Editor.Title}` : CSTables.Editor.Title);
	}

	/** The file panel as the model is now (it exists from the first project or table opened). */
	private ShowTreeInternal(): void {
		const tree = this.Widget<CSSolutionTreeController>("Files");
		const solution = this.Solution!;
		tree.SetNodes([solution.Tree]);
		for (const id of [solution.Tree.Id, ...solution.Data.Expanded[solution.Mode]]) tree.Expand(id);
	}

	/** The texts of the window in the current language. */
	private ShowTextsInternal(): void {
		const e = CSTables.Editor;
		for (const [name, text] of [["AccessLabel", e.Access], ["CloseTabButton", e.Close], ["ProblemsLabel", e.Problems]] as const) this.SetText(name, text);
		this.Menu.Find("open-project")!.Label = this.MarkedInternal(e.OpenProject);
		this.Menu.Find("save")!.Label = this.MarkedInternal(e.Save);
		this.Menu.Find("undo")!.Label = this.MarkedInternal(e.Undo);
		this.Menu.Find("redo")!.Label = this.MarkedInternal(e.Redo);
		const filters = this.Widget<CSComboBoxController<ERowFilter>>("FilterBox");
		const chosen = Math.max(0, filters.SelectedIndex);
		filters.Options.splice(0, filters.Options.length, ...[e.FilterAll, e.FilterUntranslated, e.FilterErrors, e.FilterChanged].map((label, index) => ({ Value: index as ERowFilter, Label: label })));
		filters.Choose(chosen);
		if (!this.Session) this.StatusInternal(e.NoProject);
	}

	private StatusInternal(text: string): void {
		this.Widget<CSStatusBarController>("Status").SetText(0, text);
	}

	/** An edit of the session: done, the view updated with fresh checks; what can't be done is told in the status line. */
	private StepInternal(edit: () => unknown): void {
		try {
			edit();
		} catch (error) {
			this.StatusInternal((error as Error).message);
		}
		this.Update();
	}

	/** Runs an operation, telling in the status line what went wrong. */
	private async GuardInternal(work: () => Promise<void>): Promise<void> {
		try {
			await work();
		} catch (error) {
			this.StatusInternal((error as Error).message);
		}
	}

	//#endregion

	/** Folder View or the solution view of the file panel. */
	public async SetMode(mode: ESolutionViewMode): Promise<void> {
		await this.Solution?.SetMode(mode);
	}
}

/** @deprecated Use CSLoneFile. */
export { CSLoneFile as LoneFile };

/** @deprecated Use CSTableEditorForm. */
export { CSTableEditorForm as TableEditorForm };
