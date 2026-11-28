// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSTask, CSTaskCompletionSource } from "@cse/task";
import { CSEventHub } from "../Core/EventHub";
import type { FGraphValue } from "../Documents/Graph";
import type { FJsonValue } from "../Documents/Json";
import type { FDialogOutcome, FQuasarOptions } from "../Quasar/QuasarServices";

/**
 * The UI plugin's game-thread side: what game scripts call to show the project's UI documents and to hear from them.
 * The documents live on the page (UiHostBridge); this posts commands over the "ui" channel and receives events back.
 */

export const UiChannel = "ui";

export type FUiCommand =
	| { op: "show" | "hide" | "toggle"; id: string; }
	| { op: "set-text"; id: string; widget: string; text: string; }
	| { op: "set-visible"; id: string; widget: string; visible: boolean; }
	| { op: "set-enabled"; id: string; widget: string; enabled: boolean; }
	| { op: "set-value"; id: string; widget: string; value: FJsonValue; }
	| { op: "set-items"; id: string; widget: string; items: FJsonValue[]; }
	| { op: "set-prop"; id: string; widget: string; key: string; value: FJsonValue | null; }
	| { op: "notify"; options: FQuasarOptions; }
	| { op: "dialog" | "bottom-sheet"; request: number; options: FQuasarOptions; }
	| { op: "loading"; show: boolean; options: FQuasarOptions; }
	| { op: "loading-bar"; action: "start" | "stop" | "increment"; amount?: number; }
	| { op: "fullscreen"; }
	| { op: "set-variable"; id: string; name: string; value: FGraphValue; }
	| { op: "listen"; id: string; widget: string; event: string; };

export type FUiReport =
	| { op: "event"; id: string; widget: string; event: string; args: unknown[]; }
	| { op: "reply"; request: number; ok: boolean; data: FJsonValue; }
	| { op: "error"; message: string; };

/** What a thread's channels offer (the engine's CSChannelHub). */
export interface IUiChannels {
	Post(channel: string, payload: unknown): void;
	/** A value replacing the last one of its key not sent yet (CSChannelHub.PostLatest); without it, Post. */
	PostLatest?(channel: string, key: string, payload: unknown): void;
	On(channel: string, handler: (payload: unknown) => void): () => void;
}

const Key = (id: string, widget: string, event: string): string => `${id}\u0000${widget}\u0000${event}`;

export class CSGameUi {
	/** "error": what the page could not do (an unknown document or widget). */
	public readonly Events = new CSEventHub<{ error: [message: string]; }>();
	private readonly _handlers = new Map<string, Set<(...args: unknown[]) => void>>();
	private readonly _variables = new Map<string, FGraphValue>();
	private readonly _replies =
		new Map<number, CSTaskCompletionSource<FDialogOutcome>>();
	private _nextRequest = 1;

	public constructor(private readonly _channels: IUiChannels) {
		_channels.On(UiChannel, (payload) => this.ReceiveInternal(payload as FUiReport));
	}

	/** Shows a UI document by its manifest Id. */
	public Show(id: string): void { this.PostInternal({ op: "show", id }); }
	public Hide(id: string): void { this.PostInternal({ op: "hide", id }); }
	public Toggle(id: string): void { this.PostInternal({ op: "toggle", id }); }
	/** A widget's text: a label's, a button's, a text box's value, a window's title, a status bar's first panel. */
	public SetText(id: string, widget: string, text: string): void { this.LatestInternal(Key(id, widget, "text"), { op: "set-text", id, widget, text }); }
	public SetVisible(id: string, widget: string, visible: boolean): void { this.LatestInternal(Key(id, widget, "visible"), { op: "set-visible", id, widget, visible }); }
	public SetEnabled(id: string, widget: string, enabled: boolean): void { this.LatestInternal(Key(id, widget, "enabled"), { op: "set-enabled", id, widget, enabled }); }
	/**
	 * A widget's value: a progress bar's, slider's or spinner's number (a progress bar runs 0..100 unless its document
	 * says otherwise); a Quasar widget's model (a toggle's flag, an input's text, a select's option...).
	 */
	public SetValue(id: string, widget: string, value: FJsonValue): void { this.LatestInternal(Key(id, widget, "value"), { op: "set-value", id, widget, value }); }
	/** A list box's items; a Quasar widget's list (a select's options, a table's rows, a tree's nodes). */
	public SetItems(id: string, widget: string, items: FJsonValue[]): void { this.LatestInternal(Key(id, widget, "items"), { op: "set-items", id, widget, items }); }
	/** A prop of a Quasar widget (its colour, its label, a table's columns...); null takes it off. */
	public SetProp(id: string, widget: string, key: string, value: FJsonValue | null): void { this.LatestInternal(Key(id, widget, `prop ${key}`), { op: "set-prop", id, widget, key, value }); }

	//#region Quasar's services: on the page, over the game

	/** A notification: a text, or Quasar's Notify options (type, caption, position, timeout...). */
	public Notify(options: FQuasarOptions): void { this.PostInternal({ op: "notify", options }); }
	/** A dialog (Quasar's Dialog: alert, confirm, prompt, options): completes with OK and its data, or with cancel. */
	public Dialog(options: FQuasarOptions): CSTask<FDialogOutcome> { return this.AskInternal("dialog", options); }
	/** A bottom sheet of actions (Quasar's BottomSheet): completes with OK and the action picked, or with cancel. */
	public BottomSheet(options: FQuasarOptions): CSTask<FDialogOutcome> { return this.AskInternal("bottom-sheet", options); }
	/** The page-wide loading screen, with Quasar's Loading options (a message, a spinner colour...). */
	public ShowLoading(options: FQuasarOptions = {}): void { this.PostInternal({ op: "loading", show: true, options }); }
	public HideLoading(): void { this.PostInternal({ op: "loading", show: false, options: {} }); }
	/** The loading bar at the page's edge. */
	public LoadingBar(action: "start" | "stop" | "increment", amount?: number): void { this.PostInternal(amount === undefined ? { op: "loading-bar", action } : { op: "loading-bar", action, amount }); }
	/** The page full screen, or back (a browser asks for a click before: call it from a click's handler). */
	public ToggleFullscreen(): void { this.PostInternal({ op: "fullscreen" }); }

	private AskInternal(op: "dialog" | "bottom-sheet", options: FQuasarOptions): CSTask<FDialogOutcome> {
		const request = this._nextRequest++;
		const reply = new CSTaskCompletionSource<FDialogOutcome>();
		this._replies.set(request, reply);
		this.PostInternal({ op, request, options });
		return reply.Task;
	}

	//#endregion

	/**
	 * A variable of a document (its node graph reads and tests it): how a component hands its parameters to the UI.
	 * Sent only when the value changes, so a component may set it every frame; kept by the page while the document is hidden.
	 */
	public SetVariable(id: string, name: string, value: FGraphValue): void {
		const key = Key(id, name, "");
		if (this._variables.get(key) === value) return;
		this._variables.set(key, value);
		this.LatestInternal(Key(id, name, "variable"), { op: "set-variable", id, name, value });
	}

	/** Hears a widget's event (click, change...) whenever the document is on screen; returns the unsubscribe function. */
	public On(id: string, widget: string, event: string, handler: (...args: unknown[]) => void): () => void {
		const key = Key(id, widget, event);
		let handlers = this._handlers.get(key);
		if (!handlers) {
			handlers = new Set();
			this._handlers.set(key, handlers);
			this.PostInternal({ op: "listen", id, widget, event });
		}
		handlers.add(handler);
		return () => handlers.delete(handler);
	}

	private PostInternal(command: FUiCommand): void {
		this._channels.Post(UiChannel, command);
	}

	/**
	 * A widget's state: while the page hasn't taken the last batch (a game far faster than the page draws), only
	 * the newest of each widget's text, value... waits, instead of every frame's.
	 */
	private LatestInternal(key: string, command: FUiCommand): void {
		if (this._channels.PostLatest) this._channels.PostLatest(UiChannel, key, command);
		else this._channels.Post(UiChannel, command);
	}

	private ReceiveInternal(report: FUiReport): void {
		if (report.op === "error") {
			this.Events.Emit("error", report.message);
			return;
		}
		if (report.op === "reply") {
			const reply = this._replies.get(report.request);
			this._replies.delete(report.request);
			reply?.TrySetResult({ Ok: report.ok, Data: report.data });
			return;
		}
		for (const handler of [...(this._handlers.get(Key(report.id, report.widget, report.event)) ?? [])]) handler(...report.args);
	}
}

export { CSGameUi as GameUi };

/** @deprecated Use FUiCommand. */
export type { FUiCommand as UiCommand };

/** @deprecated Use FUiReport. */
export type { FUiReport as UiReport };

/** @deprecated Use IUiChannels. */
export type { IUiChannels as UiChannels };
