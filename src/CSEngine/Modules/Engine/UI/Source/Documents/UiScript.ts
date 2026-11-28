// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { GetQuasarServices, type CSQuasarServices } from "../Quasar/QuasarServices";
import type { EMessageBoxButtons, EMessageBoxIcon, EMessageBoxResult } from "../Controls/MessageBoxController";
import type { EDialogResult } from "./DialogResult";
import { watch } from "vue";
import { Actions, Coerce, Interpolate, Test, type ECompare, type FGraphValue, type EVariableKind } from "./Graph";
import type { CSDialogService } from "./Dialogs";
import type { FUiLayout } from "./Layout";
import type { CSFormClosingEvent, CSUiDocument, FUiDocumentOptions, CSValidationContext, FValidator } from "./UiDocument";

/**
 * The behaviour of a UI made in the designer (UMG: the widget blueprint's graph; WinForms: the form's code-behind).
 * Subclass it, register it under a name, and set that name as the layout's Script. Widgets are reached by the names
 * they have in the designer. Override the hooks you need:
 *
 *   OnConstruct / OnLoad   the widgets exist (UMG NativeConstruct, WinForms Load)
 *   OnShown                the UI is on screen for the first time
 *   OnValidating / OnValidated   around a validation run (prepare the context; add form-level errors)
 *   OnClosing / OnClosed   the form is closing (cancelable) / closed, with its EDialogResult
 *   OnDestruct / OnDisposed   the UI goes away
 */
export abstract class CSUiScript {
	private _document: CSUiDocument | null = null;
	private readonly _subscriptions: (() => void)[] = [];

	public OnConstruct(): void { /* hook */ }
	public OnLoad(): void { /* hook */ }
	public OnShown(): void { /* hook */ }
	public OnValidating(_context: CSValidationContext): void { /* hook */ }
	public OnValidated(_context: CSValidationContext): void { /* hook */ }
	public OnClosing(_event: CSFormClosingEvent): void { /* hook */ }
	public OnClosed(_result: EDialogResult): void { /* hook */ }
	public OnDestruct(): void { /* hook */ }
	public OnDisposed(): void { /* hook */ }

	protected get Document(): CSUiDocument { return this._document!; }

	// These protected helper names are part of the source contract for saved and generated scripts.
	/** The controller of the widget with this name (throws if there is none). */
	protected Widget<T>(name: string): T {
		return this.Document.Controller<T>(name);
	}

	/** Subscribes to an event of a named widget for as long as the script lives (controller events, enter, leave, validated). */
	protected On(name: string, event: string, handler: (...args: unknown[]) => void): void {
		this._subscriptions.push(this.Document.On(name, event, handler));
	}

	/** Adds a validator to a widget for as long as the script lives. */
	protected Validate(name: string, validator: FValidator): void {
		this._subscriptions.push(this.Document.Validate(name, validator));
	}

	// The actions of node scripting, so generated code (and yours) reads the same as the graph.
	protected Show(name: string): void { Actions.Show(this.Document, name); }
	protected Hide(name: string): void { Actions.Hide(this.Document, name); }
	protected ToggleVisible(name: string): void { Actions.ToggleVisible(this.Document, name); }
	protected Enable(name: string): void { Actions.Enable(this.Document, name); }
	protected Disable(name: string): void { Actions.Disable(this.Document, name); }
	/** The widget is enabled while the check box is checked (or, inverted, while it isn't). */
	protected EnabledFollowsCheck(name: string, check: string, invert: boolean): void { Actions.EnabledFollowsCheck(this.Document, name, check, invert); }
	protected SetText(name: string, text: string): void { Actions.SetText(this.Document, name, text); }
	protected Focus(name: string): void { Actions.Focus(this.Document, name); }
	/** Closes the form with a result (WinForms: setting EDialogResult). */
	protected Close(result: EDialogResult): void { this.Document.Close(result); }
	/** Quasar's services: notifications, dialogs, bottom sheets, loading, full screen, Quasar's own language. */
	protected get Quasar(): CSQuasarServices { return GetQuasarServices(); }
	protected Notify(text: string, type = ""): void { Actions.Notify(text, type); }
	protected ShowLoading(text = ""): void { Actions.ShowLoading(text); }
	protected HideLoading(): void { Actions.HideLoading(); }
	protected ToggleFullscreen(): void { Actions.ToggleFullscreen(); }
	/** Another screen of the app (a document of the manifest), and back. */
	protected Navigate(id: string): void { Actions.Navigate(this.Document, id); }
	protected GoBack(): void { Actions.GoBack(this.Document); }
	protected CopyToClipboard(text: string): void { Actions.CopyToClipboard(text); }

	/** A variable of the document (its graph declares them; the game sets them through GameUi.SetVariable). */
	protected Variable(name: string): FGraphValue | undefined { return this.Document.Variables[name]; }
	protected SetVariable(name: string, value: FGraphValue): void { Actions.SetVariable(this.Document, name, value); }
	protected AddToVariable(name: string, amount: FGraphValue): void { Actions.AddToVariable(this.Document, name, amount); }
	/** Declares a variable of the document (kept as it is when its graph declared it already). */
	protected DeclareVariable(name: string, kind: `${EVariableKind}`, initial: FGraphValue, widget?: string): void {
		this.Document.DeclareVariable({ Name: name, Kind: kind as EVariableKind, Default: initial, ...(widget ? { Widget: widget } : {}) });
	}
	/** Text read as a variable's kind, with {Name} put in first: what a graph compares the variable with. */
	protected Read(name: string, text: string): FGraphValue { return Coerce(this.Document.KindOf(name), this.Format(text)); }
	/** A graph's variable test: ==, !=, >, <, >=, <= (or any). */
	protected Test(value: FGraphValue, compare: `${ECompare}`, other: FGraphValue): boolean { return Test(value, compare as ECompare, other); }
	/** Text with {Name} replaced by each variable's value. */
	protected Format(text: string): string { return Interpolate(text, this.Document.Variables); }
	/** Calls the handler with the variable's value now and on every change (until the document ends). */
	protected OnVariable(name: string, handler: (value: FGraphValue) => void): void {
		this._subscriptions.push(watch(() => this.Document.Variables[name], (value) => { if (value !== undefined) handler(value); }, { immediate: true, flush: "sync" }));
	}

	/** Shows another layout as a modal dialog; resolves with its EDialogResult. */
	protected ShowDialog(layout: FUiLayout, options: FUiDocumentOptions = {}): Promise<EDialogResult> {
		// A script only exists in a document that was given a script registry: nested dialogs use the same one.
		return this.ServiceInternal().ShowDialog(layout, { Scripts: this.Document.Scripts!, Widgets: this.Document.Widgets, ...options });
	}

	/** Shows a message box; resolves with the button chosen. */
	protected MessageBox(text: string, title?: string, buttons?: EMessageBoxButtons, icon?: EMessageBoxIcon): Promise<EMessageBoxResult> {
		return this.ServiceInternal().MessageBox(text, title, buttons, icon);
	}

	private ServiceInternal(): CSDialogService {
		const dialogs = this.Document.Dialogs;
		if (!dialogs) throw new Error("This UI has no dialog service: create its UiDocument with { Dialogs }");
		return dialogs;
	}

	/** Used by UiDocument. */
	public Attach(document: CSUiDocument): void {
		this._document = document;
		this.OnConstruct();
		this.OnLoad();
	}

	/** Used by UiDocument. */
	public Detach(): void {
		this.OnDestruct();
		this.OnDisposed();
		for (const off of this._subscriptions.splice(0)) off();
	}
}

/** Script classes by name: layouts refer to their script by this name. */
export class CSUiScriptRegistry {
	private readonly _scripts = new Map<string, new () => CSUiScript>();

	public get Names(): string[] { return [...this._scripts.keys()]; }

	public Register(name: string, script: new () => CSUiScript): this {
		if (this._scripts.has(name)) throw new Error(`A UI script named "${name}" is already registered.`);
		this._scripts.set(name, script);
		return this;
	}

	public Create(name: string): CSUiScript | null {
		const script = this._scripts.get(name);
		return script ? new script() : null;
	}
}

export { CSUiScript as UiScript, CSUiScriptRegistry as UiScriptRegistry };
