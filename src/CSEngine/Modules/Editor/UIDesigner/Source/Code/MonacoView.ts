// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { watch, type WatchStopHandle } from "vue";
import type * as Monaco from "monaco-editor";
import type { CSCodeSession } from "./CodeSession";

function Scrollbars(windows: boolean): Monaco.editor.IEditorScrollbarOptions {
	return { vertical: windows ? "visible" : "auto", horizontal: windows ? "visible" : "auto", verticalScrollbarSize: windows ? 17 : 14, horizontalScrollbarSize: windows ? 17 : 10, arrowSize: 17, verticalHasArrows: windows, horizontalHasArrows: windows, useShadows: !windows };
}

/**
 * A CodeSession shown in Monaco: a model for every code file of the project (so the language service sees the whole
 * project: its own imports resolve), the active tab's model in the editor, and every edit told to the session. A closed
 * tab's model goes back to the file's saved text (a file outside the project's list is freed). Monaco is passed in (the
 * real one in the browser, a stand-in in tests).
 */
export class CSMonacoView {
	private _editor: Monaco.editor.IStandaloneCodeEditor;
	private readonly _element: HTMLElement;
	private _windows: boolean;
	private _dark: boolean;
	private readonly _models = new Map<string, Monaco.editor.ITextModel>();
	/** Each project file's text as saved: a closed tab's model goes back to it. */
	private readonly _saved = new Map<string, string>();
	/** Done loading the project's files into the language service. */
	public readonly Loaded: Promise<void>;
	private readonly _stop: WatchStopHandle;

	public constructor(private readonly _monaco: typeof Monaco, element: HTMLElement, private readonly _session: CSCodeSession, dark = false, fontSize = 13, windows = false) {
		this._element = element; this._windows = windows; this._dark = dark;
		this._editor = _monaco.editor.create(element, { model: null, automaticLayout: true, fontSize, scrollbar: Scrollbars(windows), minimap: { enabled: false }, stickyScroll: { enabled: false }, theme: dark ? "vs-dark" : "vs" });
		this._stop = watch(() => [_session.State.Active, _session.State.Tabs.map((tab) => `${tab.Path}@${tab.Line ?? 0}`).join("\n")], () => this.ShowInternal(), { immediate: true });
		this.Loaded = this.LoadProjectInternal();
	}

	/** The project's TypeScript and JavaScript files, as models the language service sees (not shown until opened). */
	private async LoadProjectInternal(): Promise<void> {
		for (const [path, text] of Object.entries(await this._session.ReadAll())) {
			if (!/\.(ts|tsx|js)$/.test(path) || this._models.has(path)) continue;
			this._saved.set(path, text);
			this.MakeInternal(path, text, this._session.Tab(path)?.Language ?? (path.endsWith(".js") ? "javascript" : "typescript"));
		}
		// Check again what is shown: its errors were worked out before the rest of the project was there.
		const defaults = this._monaco.typescript?.typescriptDefaults;
		defaults?.setDiagnosticsOptions(defaults.getDiagnosticsOptions());
	}

	public get Editor(): Monaco.editor.IStandaloneCodeEditor { return this._editor; }

	public SetDark(dark: boolean): void {
		this._dark = dark;
		this._monaco.editor.setTheme(dark ? "vs-dark" : "vs");
	}
	public SetFontSize(fontSize: number): void { this._editor.updateOptions({ fontSize }); }
	public SetWindowsScrollbars(windows: boolean): void {
		if (windows === this._windows) return;
		// Monaco's arrow options are fixed at creation. Keep the same models and view state while replacing its surface.
		const options = this._editor.getRawOptions(); const model = this._editor.getModel();
		const state = this._editor.saveViewState(); const focused = this._editor.hasTextFocus();
		this._editor.dispose();
		this._editor = this._monaco.editor.create(this._element, { ...options, model, theme: this._dark ? "vs-dark" : "vs", scrollbar: Scrollbars(windows) });
		this._windows = windows; this._editor.restoreViewState(state);
		if (focused) this._editor.focus();
	}

	public Dispose(): void {
		this._stop();
		for (const model of this._models.values()) model.dispose();
		this._models.clear();
		this._editor.dispose();
	}

	private ShowInternal(): void {
		for (const tab of this._session.State.Tabs) this._saved.set(tab.Path, tab.Saved);
		const open = new Set(this._session.State.Tabs.map((tab) => tab.Path));
		const project = new Set(this._session.State.Files);
		for (const [path, model] of this._models) {
			if (open.has(path)) continue;
			if (project.has(path)) {
				// Closed: what the language service sees is the file again, not edits that were let go.
				const saved = this._saved.get(path)!;
				if (model.getValue() !== saved) model.setValue(saved);
				continue;
			}
			model.dispose();
			this._models.delete(path);
		}
		const active = this._session.State.Active;
		this._editor.setModel(active === null ? null : this.ModelInternal(active));
		const line = active === null ? 0 : this._session.Tab(active)?.Line ?? 0;
		if (line > 0) {
			this._editor.revealLineInCenter(line);
			this._editor.setPosition({ lineNumber: line, column: 1 });
		}
	}

	private ModelInternal(path: string): Monaco.editor.ITextModel {
		const existing = this._models.get(path);
		if (existing) return existing;
		const tab = this._session.Tab(path)!;
		return this.MakeInternal(path, tab.Text, tab.Language);
	}

	private MakeInternal(path: string, text: string, language: string): Monaco.editor.ITextModel {
		const model = this._monaco.editor.createModel(text, language, this._monaco.Uri.parse(`file:///${path}`));
		model.onDidChangeContent(() => this._session.Edit(path, model.getValue()));
		this._models.set(path, model);
		return model;
	}
}

/** @deprecated Use CSMonacoView. */
export { CSMonacoView as MonacoView };
