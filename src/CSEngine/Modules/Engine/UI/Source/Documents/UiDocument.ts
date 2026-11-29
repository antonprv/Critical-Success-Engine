// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { reactive, watch } from "vue";
import { PlaceDock, type FDockZone } from "./DockTree";
import { CSSplitController, SplitWeights } from "../Controls/SplitController";
import { CSLogger } from "../../../../../Core/Source/Logging/Logger";
import type { CSButtonController } from "../Controls/ButtonController";
import type { CSWindowController } from "../Controls/WindowController";
import { CSCancelableEvent, CSEventHub } from "../Core/EventHub";
import { EDialogResult } from "./DialogResult";
import type { CSDialogService } from "./Dialogs";
import { Coerce, CSGraphRunner, type FGraphValue, type FGraphVariable, type EVariableKind } from "./Graph";
import type { FLayoutNode, FUiLayout } from "./Layout";
import type { CSUiScript, CSUiScriptRegistry } from "./UiScript";
import { BuiltInWidgets, EWidgetType, type CSWidgetRegistry } from "./Widgets";

export interface FUiDocumentOptions {
	/** Scripts the layout may name. */
	Scripts?: CSUiScriptRegistry | undefined;
	/** Widget types the layout uses (built-ins by default). */
	Widgets?: CSWidgetRegistry;
	/** Where ShowDialog / MessageBox calls of this UI's script put their modals. */
	Dialogs?: CSDialogService;
	/** Values of its variables to start with instead of their defaults (what the game set before it showed). */
	Variables?: Readonly<Record<string, FGraphValue>>;
	/** Where Navigate and Back of its graph and script go (the UiManager that shows it). */
	Navigator?: IUiNavigator;
}

/** An app's screens: what a document navigates with (UiManager). */
export interface IUiNavigator {
	Navigate(id: string): unknown;
	Back(): unknown;
}

export interface FUiWidget {
	Node: FLayoutNode;
	/** The live control, or null for widgets without behaviour (canvas, label, image, group box). */
	Controller: object | null;
}

/** WinForms' FormClosingEvent: the result the form is closing with; Cancel() keeps it open. */
export class CSFormClosingEvent extends CSCancelableEvent {
	public constructor(public readonly Result: EDialogResult) {
		super();
	}
}

/**
 * One validation run (WinForms' ValidateChildren): which container is checked, what triggered it, data validators can
 * share, and the errors they found.
 */
export class CSValidationContext {
	public readonly Errors: { Widget: string; Message: string; }[] = [];

	public constructor(
		/** The container whose widgets are validated. */
		public readonly Container: string,
		/** The button that started it, or null when started from code. */
		public readonly Trigger: string | null,
		/** Anything validators want to share: limits, lookups, results of earlier checks. */
		public readonly Data: Record<string, unknown> = {},
	) { }

	public get IsValid(): boolean { return this.Errors.length === 0; }

	public Error(widget: string, message: string): void {
		this.Errors.push({ Widget: widget, Message: message });
	}

	/** Fails the whole run with a message that belongs to no single widget. */
	public Cancel(message: string): void {
		this.Error("", message);
	}

	public ErrorsFor(widget: string): string[] {
		return this.Errors.filter((error) => error.Widget === widget).map((error) => error.Message);
	}
}

export type FValidator = (context: CSValidationContext, widget: FUiWidget) => void;

export type FUiDocumentEvents = {
	"widget-event": [name: string, event: string, args: unknown[]];
	validated: [context: CSValidationContext];
	closing: [event: CSFormClosingEvent];
	closed: [result: EDialogResult];
};

type IUiSubscribable = { Events: CSEventHub<Record<string, unknown[]>>; };

/** Events the document adds to every widget: focus (WinForms Enter/Leave) and the result of a validating button. */
const DocumentEvents = new Set(["enter", "leave", "validated"]);

let NextDocumentId = 1;

/**
 * A UI layout brought to life: a controller for every widget, found by name, the layout's script running, and the form
 * behaviour of WinForms (lifecycle, focus events, validation, dialog results, accept and cancel buttons).
 */
export class CSUiDocument {
	public readonly Events = new CSEventHub<FUiDocumentEvents>();
	/** Unique per document: views key on it, so a rebuilt document gets fresh components (they bind their controller once). */
	public readonly Id = NextDocumentId++;
	/** Set when the layout names a script the registry doesn't have. */
	public readonly MissingScript: string | null = null;
	public readonly Widgets: CSWidgetRegistry;
	public readonly Scripts: CSUiScriptRegistry | null;
	public readonly Dialogs: CSDialogService | null;
	public readonly Navigator: IUiNavigator | null;
	/**
	 * The document's variables (its graph declares them): reactive, so the graph, scripts and views follow them at once.
	 * Write them with SetVariable, which reads a value as the variable's kind.
	 */
	public readonly Variables: Record<string, FGraphValue>;
	/** Bumped when panels are docked, so the view builds the tree again. */
	public readonly Structure = reactive({ Revision: 0 });

	private readonly _kinds = new Map<string, FGraphVariable["Kind"]>();
	private readonly _widgets = new Map<string, FUiWidget>();
	private readonly _parents = new Map<string, string>();
	private readonly _subscriptions: (() => void)[] = [];
	private readonly _validators = new Map<string, FValidator[]>();
	private readonly _errors = reactive(new Map<string, string>());
	private readonly _validClick = new Map<string, boolean>();
	private readonly _script: CSUiScript | null = null;
	private _shown = false;
	private _result: EDialogResult | null = null;
	private readonly _graph: CSGraphRunner | null = null;

	public constructor(public readonly Layout: FUiLayout, options: FUiDocumentOptions = {}) {
		this.Widgets = options.Widgets ?? BuiltInWidgets;
		this.Scripts = options.Scripts ?? null;
		this.Dialogs = options.Dialogs ?? null;
		this.Navigator = options.Navigator ?? null;
		this.BuildInternal(Layout.Root, null);
		this.Variables = reactive({});
		this.DeclareVariablesInternal(Layout.Graph?.Variables ?? [], options.Variables ?? {});
		this.BindInternal(Layout.Root);

		if (Layout.Script) {
			this._script = options.Scripts?.Create(Layout.Script) ?? null;
			if (this._script) this._script.Attach(this);
			else this.MissingScript = Layout.Script;
		}
		// The node graph runs after the script's own handlers; a button's DialogResult closes the form after both.
		if (Layout.Graph) this._graph = new CSGraphRunner(this, Layout.Graph);
		this.WireDialogResultsInternal(Layout.Root);
	}

	public get Script(): CSUiScript | null { return this._script; }
	public get Closed(): boolean { return this._result !== null; }
	/** How the form was closed; null while it is open. */
	public get Result(): EDialogResult | null { return this._result; }

	/** Sets a variable, read as its kind (an undeclared one keeps the value as it is). */
	public SetVariable(name: string, value: FGraphValue): void {
		this.Variables[name] = Coerce(this._kinds.get(name), value);
	}

	/** The kind of a declared variable. */
	public KindOf(name: string): EVariableKind | undefined {
		return this._kinds.get(name);
	}

	/**
	 * Declares a variable (a generated script does, for the graph it came from): its kind, its start value (the given
	 * one, else its default), the widget it follows. A variable declared already is left as it is.
	 */
	public DeclareVariable(variable: FGraphVariable, start?: FGraphValue): void {
		if (this._kinds.has(variable.Name)) return;
		this._kinds.set(variable.Name, variable.Kind);
		this.SetVariable(variable.Name, start ?? this.Variables[variable.Name] ?? variable.Default);
		const controller = variable.Widget ? this._widgets.get(variable.Widget)?.Controller : undefined;
		if (controller) this._subscriptions.push(watch(() => WidgetValue(controller), (value) => this.SetVariable(variable.Name, value), { immediate: true, flush: "sync" }));
	}

	private DeclareVariablesInternal(variables: readonly FGraphVariable[], initial: Readonly<Record<string, FGraphValue>>): void {
		for (const [name, value] of Object.entries(initial)) this.Variables[name] = value;
		for (const variable of variables) this.DeclareVariable(variable);
	}

	/** Props that follow variables (FLayoutNode.Bindings); a widget's value follows back. */
	private BindInternal(node: FLayoutNode): void {
		const control = this._widgets.get(node.Name)!.Controller as { SetProp?: (key: string, value: FGraphValue) => void; SetValue?: (value: FGraphValue) => void; Events?: IUiSubscribable["Events"]; } | null;
		for (const [prop, variable] of Object.entries(node.Bindings ?? {})) {
			if (!control?.SetProp) continue;
			const value = prop === "model-value";
			this._subscriptions.push(watch(() => this.Variables[variable], (current) => {
				if (current === undefined) return;
				if (value) control.SetValue!(current);
				else control.SetProp!(prop, current);
			}, { immediate: true, flush: "sync" }));
			if (value) this._subscriptions.push(control.Events!.On("change", (changed) => this.SetVariable(variable, changed as FGraphValue)));
		}
		for (const child of node.Children ?? []) this.BindInternal(child);
	}

	/**
	 * A key press: when it is one of the layout's shortcuts, presses the widget (a button's click, a Quasar widget's click
	 * event) and says it did.
	 */
	public PressHotkey(keys: string): boolean {
		const name = this.Layout.Hotkeys?.[keys];
		const control = name === undefined ? null : this._widgets.get(name)?.Controller as { PerformClick?: () => void; Raise?: (event: string, args: unknown[]) => void; Enabled?: boolean; } | null | undefined;
		if (!control || control.Enabled === false) return false;
		if (control.PerformClick) control.PerformClick();
		else if (control.Raise) control.Raise("click", []);
		else return false;
		return true;
	}

	public Find(name: string): FUiWidget | undefined {
		return this._widgets.get(name);
	}

	public Controller<T>(name: string): T {
		const widget = this._widgets.get(name);
		if (!widget) throw new Error(`No widget named "${name}".`);
		if (!widget.Controller) throw new Error(`"${name}" (${widget.Node.Type}) has no controller.`);
		return widget.Controller as T;
	}

	/** Subscribes to an event of a named widget (its controller's events, or enter / leave / validated); returns the unsubscribe function. */
	public On(name: string, event: string, handler: (...args: unknown[]) => void): () => void {
		const controller = this.Controller<IUiSubscribable>(name);
		if (!DocumentEvents.has(event)) return controller.Events.On(event, handler);
		return this.Events.On("widget-event", (widget, fired, args) => {
			if (widget === name && fired === event) handler(...args);
		});
	}

	//#region lifecycle

	/** Called by the view once it is on screen: runs the script's OnShown, once. */
	public NotifyShown(): void {
		if (this._shown) return;
		this._shown = true;
		this._script?.OnShown();
	}

	/** Closes the form with a result, unless OnClosing (or a "closing" subscriber) cancels. Returns whether it closed. */
	public Close(result: EDialogResult = EDialogResult.Cancel): boolean {
		if (this.Closed) return false;
		const closing = new CSFormClosingEvent(result);
		this._script?.OnClosing(closing);
		this.Events.Emit("closing", closing);
		if (closing.Canceled) return false;
		this._result = result;
		this._script?.OnClosed(result);
		this.Events.Emit("closed", result);
		return true;
	}

	/** Ends the script (OnDestruct, OnDisposed) and stops reporting widget events. */
	public Dispose(): void {
		this._script?.Detach();
		this._graph?.Dispose();
		for (const off of this._subscriptions.splice(0)) off();
	}

	//#endregion

	//#region validation

	/** Adds a validator to a widget; returns the function that removes it. */
	public Validate(name: string, validator: FValidator): () => void {
		if (!this._widgets.has(name)) throw new Error(`No widget named "${name}".`);
		const list = this._validators.get(name) ?? [];
		list.push(validator);
		this._validators.set(name, list);
		return () => {
			const index = list.indexOf(validator);
			if (index >= 0) list.splice(index, 1);
		};
	}

	/**
	 * Validates every widget inside a container (WinForms' ValidateChildren): the script's OnValidating prepares the
	 * context, each widget's validators run in tree order, then OnValidated. Errors are shown on the widgets.
	 */
	public ValidateChildren(container: string = this.Layout.Root.Name, data: Record<string, unknown> = {}, trigger: string | null = null): CSValidationContext {
		const context = new CSValidationContext(container, trigger, { ...data });
		const inside = this.DescendantsInternal(container);
		this._script?.OnValidating(context);
		for (const name of inside) {
			for (const validator of this._validators.get(name) ?? []) validator(context, this._widgets.get(name)!);
		}
		this._script?.OnValidated(context);

		for (const name of inside) this._errors.delete(name);
		for (const error of context.Errors) {
			if (inside.includes(error.Widget) && !this._errors.has(error.Widget)) this._errors.set(error.Widget, error.Message);
		}
		this.Events.Emit("validated", context);
		return context;
	}

	/** The first error the last validation found on a widget, or null. */
	public ErrorOf(name: string): string | null {
		return this._errors.get(name) ?? null;
	}

	//#endregion

	/** Enter and Escape inside a window: its AcceptButton / CancelButton (Escape with none closes the form with Cancel). */
	public DialogKey(window: string, code: string): boolean {
		const props = this._widgets.get(window)!.Node.Props;
		const button = code === "Enter" ? props["AcceptButton"] : code === "Escape" ? props["CancelButton"] : undefined;
		if (button === undefined) return false;
		const target = this._widgets.get(button as string)?.Controller as CSButtonController | undefined;
		if (target) target.PerformClick();
		else if (code === "Escape") this.CloseWindow(window, EDialogResult.Cancel);
		return target !== undefined || code === "Escape";
	}

	private DescendantsInternal(container: string): string[] {
		const out: string[] = [];
		const walk = (node: FLayoutNode): void => {
			for (const child of node.Children ?? []) {
				out.push(child.Name);
				walk(child);
			}
		};
		walk(this._widgets.get(container)!.Node);
		return out;
	}

	/**
	 * Drops `source` onto `target` in `zone` and rebuilds parent links. The new split is registered.
	 * Returns whether the panels moved.
	 */
	public MoveDock(source: string, target: string, zone: FDockZone): boolean {
		const names = new Set(this._widgets.keys());
		let serial = 1;
		while (names.has(`Dock${serial}`)) serial += 1;
		const wrap = PlaceDock(this.Layout.Root, source, target, zone, `Dock${serial}`);
		if (!wrap) return false;
		this.Reindex();
		return true;
	}

	/** Parent links and split weights follow the tree after a preset rearranges it. */
	public Reindex(): void {
		this._parents.clear();
		const walk = (node: FLayoutNode, parent: FLayoutNode | null): void => {
			if (!this._widgets.has(node.Name)) this.BuildInternal(node, parent);
			else if (parent) this._parents.set(node.Name, parent.Name);
			const known = this._widgets.get(node.Name)!;
			known.Node = node;
			if (node.Type === "split") {
				const weights = SplitWeights(node.Props["Weights"], node.Children?.length ?? 0);
				node.Props["Weights"] = weights;
				const split = known.Controller as CSSplitController | null;
				if (split) {
					split.Axis = node.Props["Axis"] === "vertical" ? "vertical" : "horizontal";
					split.SetWeights(weights);
				}
			}
			for (const child of node.Children ?? []) walk(child, node);
		};
		walk(this.Layout.Root, null);
		this.Structure.Revision += 1;
	}

	private BuildInternal(node: FLayoutNode, parent: FLayoutNode | null): void {
		if (this._widgets.has(node.Name)) {
			if (parent) this._parents.set(node.Name, parent.Name);
			return;
		}
		const definition = this.Widgets.Get(node.Type)!;
		const controller = definition.CreateController?.(node) ?? null;
		this._widgets.set(node.Name, { Node: node, Controller: controller });
		if (parent) this._parents.set(node.Name, parent.Name);

		const report = (event: string, args: unknown[]): void =>
			this.Events.Emit("widget-event", node.Name, event, args);

		if (controller) {
			for (const event of definition.Events) {
				this._subscriptions
					.push(
						(controller as IUiSubscribable)
							.Events
							.On(event, (...args) => report(event, args))
					);
			}
			this._subscriptions
				.push(
					(controller as IUiSubscribable)
						.Events
						.On("focus-change", (focused) => report(focused ? "enter" : "leave", []))
				);
		}
		if (node.Type === EWidgetType.Button && node.Props["CausesValidation"]) {
			// Validation runs before the click handlers: they can read the outcome from the "validated" event.
			this._subscriptions.push((controller as IUiSubscribable).Events.On("click", () => {
				const context = this.ValidateChildren(parent!.Name, {}, node.Name);
				this._validClick.set(node.Name, context.IsValid);
				report("validated", [context]);
			}));
		}
		if (node.Type === EWidgetType.Window && parent) {
			this._subscriptions
				.push((controller as IUiSubscribable)
					.Events
					.On("closing", (event) => {
						if (this.IsMainWindowInternal(node.Name)) {
							if (!this.Close(EDialogResult.Cancel)) {
								(event as CSCancelableEvent).Cancel();
							}
						}
						else {
							(event as CSCancelableEvent).Cancel();
							this.CloseWindow(node.Name, EDialogResult.Cancel);
						}
					})
				);
		}

		for (const child of node.Children ?? []) {
			this.BuildInternal(child, node);
		}
	}

	/** The main window is the first top-level one: only its result (or an explicit Close document) ends the document. */
	private IsMainWindowInternal(name: string): boolean {
		return this._parents.get(name) === this.Layout.Root.Name && this.Layout.Root.Children?.[0]?.Name === name;
	}

	/** The nearest window above a widget, or null. */
	private WindowOfInternal(name: string): string | null {
		for (let up = this._parents.get(name); up; up = this._parents.get(up)) {
			if (this._widgets.get(up)!.Node.Type === "window") return up;
		}
		return null;
	}

	/** Closes a window with a result; the document closes only when it is the main window. */
	public CloseWindow(window: string, result: EDialogResult | undefined): boolean {
		if (result === undefined) {
			CSLogger.LogError(`Error: ${window} closed with undefined dialog result`);
			return false;
		}

		if (this.IsMainWindowInternal(window)) return this.Close(result);
		this.Controller<CSWindowController>(window).CloseWith(result!);
		return true;
	}

	private WireDialogResultsInternal(node: FLayoutNode): void {
		const result = node.Props["DialogResult"] as EDialogResult | undefined;
		if (node.Type === EWidgetType.Button && result !== EDialogResult.None) {

			this._subscriptions
				.push(
					(this._widgets.get(node.Name)!
						.Controller as IUiSubscribable)
						.Events.On("click", () => {
							if (node.Props["CausesValidation"] && !this._validClick.get(node.Name)) {
								return;
							}
							const window = this.WindowOfInternal(node.Name);
							if (window) {
								this.CloseWindow(window, result);
							}
							else {
								this.Close(result);
							}
						})
				);

		}
		for (const child of node.Children ?? []) this.WireDialogResultsInternal(child);
	}
}

/** What a variable following a widget reads: a check box's checked, a value (text box, slider, combo box's index), else its text. */
function WidgetValue(controller: object): FGraphValue {
	const control = controller as { Checked?: boolean; Value?: unknown; SelectedIndex?: number; Label?: string; };
	if (typeof control.Checked === "boolean") return control.Checked;
	if (typeof control.Value === "string" || typeof control.Value === "number") return control.Value;
	if (typeof control.SelectedIndex === "number") return control.SelectedIndex;
	return control.Label ?? "";
}

/** @deprecated Use FUiDocumentOptions. */
export type { FUiDocumentOptions as UiDocumentOptions };

/** @deprecated Use IUiNavigator. */
export type { IUiNavigator as UiNavigator };

/** @deprecated Use FUiWidget. */
export type { FUiWidget as UiWidget };

/** @deprecated Use FValidator. */
export type { FValidator as Validator };

/** @deprecated Use FUiDocumentEvents. */
export type { FUiDocumentEvents as UiDocumentEvents };

export { CSUiDocument as UiDocument, CSValidationContext as ValidationContext, CSFormClosingEvent as FormClosingEvent };
