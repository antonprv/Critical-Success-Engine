// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import { shallowReactive, watch, type WatchStopHandle } from "vue";
import { CSButtonController } from "../Controls/ButtonController";
import { CSGameButtonController } from "../Controls/GameButtonController";
import { CSJoystickController } from "../Controls/JoystickController";
import type { FUiLayout } from "../Documents/Layout";
import type { IUiChannels } from "./GameUi";

/** What the page offers the touch scheme (Core's PageUi). */
export interface ITouchPage {
	readonly State: { loading: { visible: boolean; }; menu: { visible: boolean; }; };
	Pause(): void;
	SetTouchMode(enabled: boolean): void;
}

type FTouchAction = { Name: string; Label: string; Touch: string; };
type FTouchBindingsSnapshot = { op: string; activeMap: string | null; touchLayout?: FTouchControlLayout; maps: { Name: string; Actions: FTouchAction[]; }[]; };
/** Where each control's middle is, as shares of the screen, by its key ("MoveStick", "LookStick", "Button:Jump", "Pause"). */
type FTouchControlLayout = Record<string, { X: number; Y: number; }>;

const Round = (value: number): number => FMath.Round(value * 1000) / 1000;
const Clamp = (value: number): number => Round(FMath.Min(1, FMath.Max(0, value)));

/** How far a stick pushes an action, by the direction its name ends with (MoveForward, LookLeft, SteerRight...). */
function Push(name: string, x: number, y: number): number {
	if (/(Forward|Up)$/.test(name)) return FMath.Max(0, -y);
	if (/(Back|Down)$/.test(name)) return FMath.Max(0, y);
	if (name.endsWith("Left")) return FMath.Max(0, -x);
	return name.endsWith("Right") ? FMath.Max(0, x) : 0;
}

/**
 * The touch scheme on the page: sticks and buttons for the actions of the game's action map in force, over the game
 * while it plays. On with the "TouchControls" setting - with the keyboard and gamepad, not instead of them - and then
 * the game doesn't take the mouse (a phone has no pointer lock); its pause button stands in for Esc.
 */
export class CSTouchControls {
	// Shallow: what is on screen changes; the controls' own state is followed by their components.
	public readonly State = shallowReactive({
		Enabled: false,
		Visible: false,
		MoveStick: null as CSJoystickController | null,
		LookStick: null as CSJoystickController | null,
		Buttons: [] as { Action: string; Controller: CSGameButtonController; }[],
		/** The player is putting the controls where they want them. */
		Arranging: false,
		/** The key of the control being dragged. */
		Dragging: null as string | null,
		/** The player's layout for the game's input manifest (from the game), and the one being arranged. */
		Saved: {} as FTouchControlLayout,
		Draft: null as FTouchControlLayout | null,
	});
	/**
	 * The UI document the controls' places come from (EngineTouch: MoveStick, LookStick, Pause, Button1..8): a
	 * project edits it in the UI Designer; arranging (Done) writes the new places into it.
	 */
	public Document: FUiLayout | null = null;
	private _documentPlaces: FTouchControlLayout = {};
	public readonly PauseButton = new CSGameButtonController({ Label: "II" });
	public readonly DoneButton = new CSButtonController({ Label: "Done", IsDefault: true });
	public readonly ResetButton = new CSButtonController({ Label: "Reset" });
	private _back: (() => void) | undefined;

	private readonly _stops: (WatchStopHandle | (() => void))[] = [];

	public constructor(private readonly _channels: IUiChannels, private readonly _page: ITouchPage) {
		this._stops.push(_channels.On("settings", (payload) => {
			const message = payload as { op: string; values?: Record<string, unknown>; };
			if (message.op !== "definitions") return;
			const on = message.values?.["TouchControls"] === true;
			if (on === this.State.Enabled) return;
			this.State.Enabled = on;
			_page.SetTouchMode(on);
		}));
		this._stops.push(_channels.On("input", (payload) => {
			if ((payload as FTouchBindingsSnapshot).op === "bindings") this.BuildInternal(payload as FTouchBindingsSnapshot);
		}));
		this._stops.push(watch(() => this.State.Arranging || (this.State.Enabled && !_page.State.menu.visible && !_page.State.loading.visible), (visible) => {
			this.State.Visible = visible;
			if (visible) _channels.Post("input", { op: "request" }); // the actions of the map in force, now
		}, { immediate: true }));
		this.PauseButton.Events.On("click", () => this.Pause());
		this.DoneButton.Events.On("click", () => this.Done());
		this.ResetButton.Events.On("click", () => this.ResetLayout());
	}

	/** Where a control's middle is: where the player put it, else its default place. */
	public Position(key: string): { X: number; Y: number; } {
		// While arranging the draft is the whole layout (it starts as a copy of the saved one; empty: the defaults).
		const layout = this.State.Draft ?? this.State.Saved;
		return layout[key] ?? this.DefaultPositionInternal(key);
	}

	/** Arranging: the controls show (also in the menu) and are dragged instead of pressed. back: where Done returns. */
	public StartArranging(back?: () => void): void {
		this._back = back;
		this.State.Draft = { ...this.State.Saved };
		this.State.Arranging = true;
	}

	/** A control dragged to a new middle (kept on the screen). */
	public MoveItem(key: string, x: number, y: number): void {
		this.State.Draft = { ...this.State.Draft, [key]: { X: Clamp(x), Y: Clamp(y) } };
	}

	/** Back to the default places (kept when Done). */
	public ResetLayout(): void {
		this.State.Draft = {};
	}

	/** Keeps the layout (the game stores it for its input manifest) and goes back. */
	public Done(): void {
		if (!this.State.Draft) return; // not arranging: nothing to keep (and the saved layout stays)
		const layout = this.State.Draft;
		this._channels.Post("input", { op: "touch-layout", layout });
		this.State.Saved = layout;
		this.State.Draft = null;
		this.WriteDocumentInternal();
		this.State.Arranging = false;
		this.State.Dragging = null;
		this._back?.();
	}

	/** Takes the controls' places from a UI document (the middle of each widget, as shares of its canvas). */
	public UseDocument(layout: FUiLayout): void {
		this.Document = layout;
		const { Width, Height } = layout.Root;
		this._documentPlaces = Object.fromEntries((layout.Root.Children ?? []).map((node) => [node.Name, { X: Round((node.X + node.Width / 2) / Width), Y: Round((node.Y + node.Height / 2) / Height) }]));
	}

	/** The document's widget for a control: the sticks and Pause by name, the n-th action's button in slot Button<n>. */
	private SlotInternal(key: string): string {
		if (!key.startsWith("Button:")) return key;
		return `Button${this.State.Buttons.findIndex((button) => `Button:${button.Action}` === key) + 1}`;
	}

	/** Writes each control's place into its widget of the document (arranging changes the document). */
	private WriteDocumentInternal(): void {
		const layout = this.Document;
		if (!layout) return;
		const keys = ["MoveStick", "LookStick", "Pause", ...this.State.Buttons.map((button) => `Button:${button.Action}`)];
		for (const key of keys) {
			const node = layout.Root.Children?.find((child) => child.Name === this.SlotInternal(key));
			if (!node) continue;
			const place = this.Position(key);
			node.X = FMath.Round(place.X * layout.Root.Width - node.Width / 2);
			node.Y = FMath.Round(place.Y * layout.Root.Height - node.Height / 2);
		}
	}

	/** The default places: the document's, else the sticks in the bottom corners, the buttons in rows above the right one, pause at the top. */
	private DefaultPositionInternal(key: string): { X: number; Y: number; } {
		const placed = this._documentPlaces[this.SlotInternal(key)];
		if (placed) return placed;
		const defaults: FTouchControlLayout = { MoveStick: { X: 0.14, Y: 0.78 }, LookStick: { X: 0.86, Y: 0.78 }, Pause: { X: 0.95, Y: 0.08 } };
		if (defaults[key]) return defaults[key];
		const index = this.State.Buttons.findIndex((button) => `Button:${button.Action}` === key);
		if (index < 0) return { X: 0.5, Y: 0.5 };
		return { X: Round(0.92 - (index % 4) * 0.1), Y: Round(0.5 - FMath.Floor(index / 4) * 0.15) };
	}

	public Pause(): void {
		this._page.Pause();
	}

	public Dispose(): void {
		for (const stop of this._stops.splice(0)) stop();
	}

	private BuildInternal(snapshot: FTouchBindingsSnapshot): void {
		const actions = snapshot.maps.find((map) => map.Name === snapshot.activeMap)?.Actions ?? [];
		this.State.Saved = snapshot.touchLayout ?? {};
		const of = (kind: string) => actions.filter((action) => action.Touch === kind);
		this.State.MoveStick = this.StickInternal(of("MoveStick"));
		this.State.LookStick = this.StickInternal(of("LookStick"));
		this.State.Buttons = of("Button").map((action) => ({ Action: action.Name, Controller: this.ButtonInternal(action) }));
	}

	private StickInternal(actions: FTouchAction[]): CSJoystickController | null {
		if (actions.length === 0) return null;
		const stick = new CSJoystickController();
		stick.Events.On("move", (x, y) => {
			for (const action of actions) this.TouchInternal(action.Name, Push(action.Name, x, y));
		});
		return stick;
	}

	private ButtonInternal(action: FTouchAction): CSGameButtonController {
		const button = new CSGameButtonController({ Label: action.Label });
		button.Events.On("press", () => this.TouchInternal(action.Name, 1));
		button.Events.On("release", () => this.TouchInternal(action.Name, 0));
		return button;
	}

	private TouchInternal(action: string, value: number): void {
		this._channels.Post("input", { op: "touch", action, value });
	}
}

export { CSTouchControls as TouchControls };

/** @deprecated Use ITouchPage. */
export type { ITouchPage as TouchPage };
