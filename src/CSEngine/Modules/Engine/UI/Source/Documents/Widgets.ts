// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { defineComponent, h, type Component, type PropType } from "vue";
import WinButton from "../Components/WinButton.vue";
import WinCheckBox from "../Components/WinCheckBox.vue";
import WinComboBox from "../Components/WinComboBox.vue";
import WinGameButton from "../Components/WinGameButton.vue";
import WinGroupBox from "../Components/WinGroupBox.vue";
import WinJoystick from "../Components/WinJoystick.vue";
import WinListView from "../Components/WinListView.vue";
import WinProgressBar from "../Components/WinProgressBar.vue";
import WinRadioGroup from "../Components/WinRadioGroup.vue";
import WinSlider from "../Components/WinSlider.vue";
import WinSpinner from "../Components/WinSpinner.vue";
import WinMenuBar from "../Components/WinMenuBar.vue";
import WinStatusBar from "../Components/WinStatusBar.vue";
import WinToast from "../Components/WinToast.vue";
import WinTextBox from "../Components/WinTextBox.vue";
import WinDesktop from "../Components/WinDesktop.vue";
import WinSplit from "../Components/WinSplit.vue";
import WinWindow from "../Components/WinWindow.vue";
import WinSolutionTree from "../Components/WinSolutionTree.vue";
import WinDataGrid from "../Components/WinDataGrid.vue";
import WinDevConsole from "../Components/WinDevConsole.vue";
import WinStatOverlay from "../Components/WinStatOverlay.vue";
import WinFrameTrack from "../Components/WinFrameTrack.vue";
import WinTimingView from "../Components/WinTimingView.vue";
import WinLineChart from "../Components/WinLineChart.vue";
import { CSButtonController } from "../Controls/ButtonController";
import { CSCheckBoxController, ECheckState } from "../Controls/CheckBoxController";
import { CSComboBoxController } from "../Controls/ComboBoxController";
import { CSGameButtonController } from "../Controls/GameButtonController";
import { CSJoystickController } from "../Controls/JoystickController";
import { CSLabelController } from "../Controls/LabelController";
import { CSListViewController, ESelectionMode } from "../Controls/ListViewController";
import { CSProgressBarController } from "../Controls/ProgressBarController";
import { CSRadioGroupController } from "../Controls/RadioGroupController";
import { CSSliderController } from "../Controls/SliderController";
import { CSSpinnerController } from "../Controls/SpinnerController";
import { CSSplitController, SplitWeights } from "../Controls/SplitController";
import { CSMenuController } from "../Controls/MenuController";
import { CSStatusBarController } from "../Controls/StatusBarController";
import { CSToastController } from "../Controls/ToastController";
import { CSTextBoxController } from "../Controls/TextBoxController";
import { CSWindowController } from "../Controls/WindowController";
import { CSSolutionTreeController, type FSolutionTreeNode } from "../Controls/SolutionTreeController";
import { CSDataGridController, type FDataGridColumn } from "../Controls/DataGridController";
import { CSDevConsoleController } from "../Controls/DevConsoleController";
import { CSStatOverlayController } from "../Controls/StatOverlayController";
import { CSFrameTrackController, CSLineChartController, CSTimingViewController } from "../Controls/ProfilerControllers";
import { UseControl } from "../Core/UseControl";
import { EDialogResult, DialogResults } from "./DialogResult";
import { IsJson, type FJsonValue } from "./Json";
import { QuasarWidgets } from "../Quasar/QuasarWidgets";
import type { FChildTemplate } from "../Quasar/QuasarTypes";
import type { FLayoutNode } from "./Layout";
import type { CSUiDocument } from "./UiDocument";

/** The built-in widget types. Custom types are any other string registered in a WidgetRegistry. */
export const enum EWidgetType {
	Canvas = "canvas",
	Window = "window",
	/** A desktop that stacks, activates and rearranges its child windows. */
	Desktop = "desktop",
	GroupBox = "groupbox",
	/** A row that wraps its children when the window is too narrow for one line. */
	Bar = "bar",
	/** Panels that fill a row or a column. A sash moves the two sides it touches. */
	Split = "split",
	Label = "label",
	Image = "image",
	Button = "button",
	CheckBox = "checkbox",
	RadioGroup = "radiogroup",
	TextBox = "textbox",
	Spinner = "spinner",
	ComboBox = "combobox",
	ProgressBar = "progressbar",
	Slider = "slider",
	Joystick = "joystick",
	GameButton = "gamebutton",
	ListBox = "listbox",
	StatusBar = "statusbar",
	MenuBar = "menubar",
	Toast = "toast",
	SolutionTree = "solutiontree",
	DataGrid = "datagrid",
	/** The developer console (Unreal's: `~`), drawn over the whole screen. */
	DevConsole = "devconsole",
	/** The console's stat overlays (stat fps, stat unit...). */
	StatOverlay = "statoverlay",
	/** The profiler's Frames panel (Unreal Insights'): a bar per frame. */
	FrameTrack = "frametrack",
	/** The profiler's Timing view: a track per thread, its spans nested. */
	TimingView = "timingview",
	/** Lines of counters over time (the profiler's counters and memory). */
	LineChart = "linechart",
}

export const enum EPropKind {
	Text = "text",
	Number = "number",
	Boolean = "boolean",
	/** A list of strings, edited one per line. */
	Lines = "lines",
	/** A list of strings the designer edits as a count plus one name per item (the items of a combo box or radio buttons). */
	Items = "items",
	/** One of the definition's Choices. */
	Choice = "choice",
	/** Any JSON: objects and lists of them (a table's columns and rows, a tree's nodes). */
	Json = "json",
	/** Validation rules of a field: Quasar's rule names or rule specs (see QuasarRules). */
	Rules = "rules",
}

/** What a layout file holds in a prop: JSON. */
export type FPropValue = FJsonValue;

/** @deprecated Use FPropValue. */
export type PropValue = FPropValue;

export interface FPropDefinition {
	Key: string;
	Label: string;
	Kind: EPropKind;
	Default: FPropValue;
	/** The allowed values of a Choice prop. */
	Choices?: readonly string[];
}

/**
 * Everything the designer, layout files and the runtime need to know about one widget type. Register one to plug your
 * own Vue component into the whole pipeline.
 */
export interface FWidgetDefinition {
	/** The id stored in layout files. */
	Type: string;
	Label: string;
	/** Can hold child widgets; its Component receives them in its default slot. */
	Container: boolean;
	/** Width and height when dropped from the palette. */
	Size: [number, number];
	Props: FPropDefinition[];
	/** Controller events scripts can subscribe to (and that the designer's preview logs). */
	Events: string[];
	/** Not offered in the palette (the root canvas). */
	Hidden?: boolean;
	/** The palette's group ("Quasar: Forms"); the toolkit's own widgets when absent. */
	Group?: string;
	/**
	 * Props aren't limited to `Props` (only what the widget starts with): a layout may hold any other prop, as JSON
	 * (Quasar's widgets: the designer knows their props from Quasar's catalog).
	 */
	OpenProps?: boolean;
	/** Widgets a node of this type starts with (CreateNode): a tab bar's tabs, a list's items. */
	Children?: FChildTemplate[];
	/**
	 * The named slots child widgets can go into (FLayoutNode.Slot). Such a widget lays its children out itself, in the
	 * flow of its slots, not at their X and Y.
	 */
	Slots?: string[];
	/** The live control for a node (anything with an `Events` EventHub); omit for widgets without behaviour. */
	CreateController?: (node: FLayoutNode) => object;
	/** Draws the widget. Props: `node`, `controller` (null if it has none) and `document`; slot: its children. */
	Component: Component;
}

/** Whether a widget's pop-ups stay inside its window (the default) or may float above everything (see FLayoutNode.EmbedInWindow). */
export function IsEmbeddedInWindow(node: FLayoutNode): boolean {
	return node.EmbedInWindow !== false;
}

export const KindCheck: Record<EPropKind, (value: unknown) => boolean> = {
	[EPropKind.Text]: (value) => typeof value === "string",
	[EPropKind.Number]: (value) => typeof value === "number" && Number.isFinite(value),
	[EPropKind.Boolean]: (value) => typeof value === "boolean",
	[EPropKind.Lines]: (value) => Array.isArray(value) && value.every((line) => typeof line === "string"),
	[EPropKind.Items]: (value) => Array.isArray(value) && value.every((line) => typeof line === "string"),
	[EPropKind.Choice]: (value) => typeof value === "string",
	[EPropKind.Json]: (value) => IsJson(value),
	[EPropKind.Rules]: (value) => Array.isArray(value) && IsJson(value),
};

/** Whether a value fits a prop: the right kind, and one of its choices if it has any. */
export function IsValidProp(definition: FPropDefinition, value: unknown): boolean {
	return KindCheck[definition.Kind](value) && (definition.Choices === undefined || definition.Choices.includes(value as string));
}

/** The palette group of a widget type. */
export function GroupOf(definition: FWidgetDefinition): string {
	return definition.Group ?? ToolkitGroup;
}

/** The palette group of the toolkit's own widgets. */
export const ToolkitGroup = "Controls";

/** Widget types by id. Use `BuiltInWidgets.Extend()` to get a registry of your own with the built-ins in it. */
export class CSWidgetRegistry {
	private readonly _definitions = new Map<string, FWidgetDefinition>();

	public get Types(): string[] { return [...this._definitions.keys()]; }
	/** What the designer's palette offers, in registration order. */
	public get Palette(): string[] { return this.Types.filter((type) => !this._definitions.get(type)!.Hidden); }

	public Get(type: string): FWidgetDefinition | undefined {
		return this._definitions.get(type);
	}

	public Has(type: string): boolean {
		return this._definitions.has(type);
	}

	public Register(definition: FWidgetDefinition): this {
		if (this._definitions.has(definition.Type)) throw new Error(`A widget type "${definition.Type}" is already registered.`);
		this._definitions.set(definition.Type, definition);
		return this;
	}

	public Extend(): CSWidgetRegistry {
		const copy = new CSWidgetRegistry();
		for (const definition of this._definitions.values()) copy.Register(definition);
		return copy;
	}
}

//#region built-in widgets

const ViewProps = {
	node: { type: Object as PropType<FLayoutNode>, required: true },
	controller: { type: Object as PropType<object | null>, default: null },
	document: { type: Object as PropType<CSUiDocument>, required: true },
} as const;

/** A toolkit component bound to the widget's controller. */
const Control = (component: Component): Component => defineComponent({
	props: ViewProps,
	setup: (props) => () => h(component, { controller: props.controller }),
});

/** The canvas: its Fill (none, a solid colour, a gradient, or the skin's desktop), opacity and backdrop blur are drawn behind its children. */
const CanvasView = defineComponent({
	inheritAttrs: false,
	props: ViewProps,
	setup: (props, { slots }) => () => {
		const p = props.node.Props;
		const fill = (p["Fill"] as string | undefined) ?? "none", a = (p["Color"] as string | undefined) ?? "#000000", b = (p["Color2"] as string | undefined) ?? "#004e98";
		const blur = (p["Blur"] as number | undefined) ?? 0, opacity = (p["Opacity"] as number | undefined) ?? 1;
		const skin = fill === "skin";
		const background = skin ? "var(--skin-desktop, none)" : fill === "solid" ? a : fill === "gradient" ? `linear-gradient(${(p["Angle"] as number | undefined) ?? 180}deg, ${a}, ${b})` : "none";
		const filter = skin ? "blur(var(--skin-desktop-blur, 0px))" : blur > 0 ? `blur(${blur}px)` : "none";
		const bg = fill === "none" ? null : h("div", {
			class: skin ? "win-fill win-fill--skin" : "win-fill",
			style: { position: "absolute", inset: "0", pointerEvents: "none", background, opacity: skin ? "var(--skin-desktop-opacity, 1)" : String(opacity), backdropFilter: filter, WebkitBackdropFilter: filter },
		});
		return [bg, slots["default"]!()];
	},
});

/** A window, with the dialog keys: Enter presses its AcceptButton, Escape its CancelButton (WinForms). */
const WindowView = defineComponent({
	props: ViewProps,
	setup: (props, { slots }) => {
		const OnKeyDown = (event: KeyboardEvent): void => {
			// A focused button presses itself on Enter, and Enter in a multiline box is a new line.
			if (event.code === "Enter" && (event.target as Element).matches("button, textarea")) return;
			if (props.document.DialogKey(props.node.Name, event.code)) event.preventDefault();
		};
		return () => h(WinWindow, { controller: props.controller as CSWindowController, document: props.document, dockId: props.node.Name, onKeydown: OnKeyDown }, { default: () => slots["default"]!() });
	},
});

const GroupBoxView = defineComponent({
	props: ViewProps,
	setup: (props, { slots }) => () => h(WinGroupBox, { title: props.node.Props["Title"] as string }, { default: () => slots["default"]!() }),
});

const LabelView = defineComponent({
	props: ViewProps,
	setup: (props) => () => h("span", {
		class: "win-layout__label",
		style: {
			fontSize: `${props.node.Props["FontSize"]}px`,
			fontWeight: props.node.Props["Bold"] ? "bold" : "normal",
			fontStyle: props.node.Props["Italic"] ? "italic" : "normal",
			fontFamily: (props.node.Props["FontFamily"] as string | undefined) || undefined,
			// One line unless the label wraps; the theme's colour unless it names one; left unless aligned otherwise.
			whiteSpace: props.node.Props["Wrap"] ? "normal" : "nowrap",
			color: (props.node.Props["Color"] as string | undefined) || undefined,
			textAlign: (props.node.Props["Align"] as string | undefined) ?? "left",
		},
	}, (props.controller as CSLabelController).Label),
});

const ImageView = defineComponent({
	props: ViewProps,
	setup: (props) => () => (props.node.Props["Source"]
		? h("img", { class: "win-layout__image", src: props.node.Props["Source"], alt: "", draggable: false, style: { objectFit: props.node.Props["Fit"] } })
		: h("div", { class: "win-layout__image-placeholder" }, "Image")),
});

const ListBoxView = defineComponent({
	props: ViewProps,
	setup: (props) => () => h(WinListView, { controller: props.controller as CSListViewController<unknown>, fitContent: props.node.Props["FitContent"] === true, columns: [{ Key: "text", Label: props.node.Props["Header"] as string }] }),
});

const ComboBoxView = defineComponent({
	props: ViewProps,
	setup: (props) => () => h(WinComboBox, { controller: props.controller as CSComboBoxController<string>, embedded: IsEmbeddedInWindow(props.node) }),
});

const Prop = (Key: string, Label: string, Kind: EPropKind, Default: FPropValue): FPropDefinition => ({ Key, Label, Kind, Default });
const Enabled = Prop("Enabled", "Enabled", EPropKind.Boolean, true);
const Text = (value: string): FPropDefinition => Prop("Text", "Text", EPropKind.Text, value);
const Range = (value: number): FPropDefinition[] => [Prop("Min", "Minimum", EPropKind.Number, 0), Prop("Max", "Maximum", EPropKind.Number, 100), Prop("Value", "Value", EPropKind.Number, value)];

const P = (node: FLayoutNode) => ({
	text: (key: string): string => node.Props[key] as string,
	number: (key: string): number => node.Props[key] as number,
	flag: (key: string): boolean => node.Props[key] as boolean,
	lines: (key: string): string[] => node.Props[key] as string[],
});

export const BuiltInWidgets = new CSWidgetRegistry()
	.Register({
		Type: EWidgetType.Canvas,
		Label: "Canvas",
		Container: true,
		Size: [800, 500],
		Props: [
			{ ...Prop("Fill", "Fill", EPropKind.Choice, "none"), Choices: ["none", "solid", "gradient", "skin"] },
			Prop("Color", "Color (CSS)", EPropKind.Text, "#000000"),
			Prop("Color2", "Gradient end (CSS)", EPropKind.Text, "#004e98"),
			Prop("Angle", "Gradient angle", EPropKind.Number, 180),
			Prop("Opacity", "Opacity (0..1)", EPropKind.Number, 1),
			Prop("Blur", "Backdrop blur, px", EPropKind.Number, 0),
		],
		Events: ["close", "dialog-result"],
		Hidden: true,
		Component: CanvasView
	})
	.Register({
		Type: EWidgetType.Window,
		Label: "Window",
		Container: true,
		Size: [320, 240],
		Events: ["close", "dialog-result"],
		Component: WindowView,
		Props: [
			Prop("Title", "Title", EPropKind.Text, "Window"), Prop("Closable", "Close box", EPropKind.Boolean, true), Prop("Minimizable", "Minimize box", EPropKind.Boolean, true),
			Prop("MenuButton", "Panel menu", EPropKind.Boolean, false), Prop("Maximizable", "Maximize box", EPropKind.Boolean, true), Prop("Resizable", "Resizable", EPropKind.Boolean, true),
			Prop("Frameless", "Frameless (no title bar or border)", EPropKind.Boolean, false),
			Prop("AcceptButton", "Accept button (Enter)", EPropKind.Text, ""), Prop("CancelButton", "Cancel button (Escape)", EPropKind.Text, ""),
			Prop("Visible", "Shown at start", EPropKind.Boolean, true),
		],
		CreateController: (node) => {
			const p = P(node);
			return UseControl(new CSWindowController({ Title: p.text("Title"), X: node.X, Y: node.Y, Width: node.Width, Height: node.Height, Closable: p.flag("Closable"), MenuButton: p.flag("MenuButton"), Minimizable: p.flag("Minimizable"), Maximizable: p.flag("Maximizable"), Resizable: p.flag("Resizable"), Frameless: p.flag("Frameless"), Visible: p.flag("Visible") }));
		},
	})
	.Register({
		Type: EWidgetType.Desktop,
		Label: "Desktop",
		Container: true,
		Size: [800, 500],
		Events: [],
		Props: [],
		Slots: ["default"],
		Component: defineComponent({
			props: ViewProps,
			setup: (_props, { slots }) => () => h(WinDesktop, null, { default: () => slots["default"]?.() }),
		}),
	})
	.Register({ Type: EWidgetType.GroupBox, Label: "Group box", Container: true, Size: [200, 120], Events: [], Props: [Prop("Title", "Title", EPropKind.Text, "Group")], Component: GroupBoxView })
	.Register({
		Type: EWidgetType.Bar, Label: "Bar", Container: true, Slots: ["default"], Size: [400, 36], Events: [], Props: [],
		Component: defineComponent({ props: ViewProps, setup: (_props, { slots }) => () => h("div", { class: "win-bar" }, slots["default"]?.()) }),
	})
	.Register({
		Type: EWidgetType.Split, Label: "Split", Container: true, Slots: ["default"], Size: [400, 240], Events: [],
		Props: [
			{ ...Prop("Axis", "Axis", EPropKind.Choice, "horizontal"), Choices: ["horizontal", "vertical"] },
			Prop("Weights", "Weights", EPropKind.Json, []),
		],
		CreateController: (node) => UseControl(new CSSplitController(node.Props["Axis"] === "vertical" ? "vertical" : "horizontal", SplitWeights(node.Props["Weights"], node.Children?.length ?? 0))),
		Component: WinSplit,
	})
	.Register({
		Type: EWidgetType.Label, Label: "Label", Container: false, Size: [100, 16], Events: [], Props: [
			Text("Label"), Prop("FontSize", "Font size", EPropKind.Number, 11), Prop("Bold", "Bold", EPropKind.Boolean, false),
			Prop("Wrap", "Wrap text", EPropKind.Boolean, false), Prop("Color", "Text color (CSS, empty: the theme's)", EPropKind.Text, ""),
			{ ...Prop("Align", "Align", EPropKind.Choice, "left"), Choices: ["left", "center", "right"] },
			Prop("Italic", "Italic", EPropKind.Boolean, false), Prop("FontFamily", "Font family (CSS, empty: the theme's)", EPropKind.Text, ""),
		], Component: LabelView,
		// A live widget: scripts (and node graphs) change its text and visibility.
		CreateController: (node) => UseControl(new CSLabelController({ Label: P(node).text("Text") }))
	})
	.Register({ Type: EWidgetType.Image, Label: "Image", Container: false, Size: [64, 64], Events: [], Props: [Prop("Source", "Image URL", EPropKind.Text, ""), Prop("Fit", "Fit (contain, cover, fill)", EPropKind.Text, "contain")], Component: ImageView })
	.Register({
		Type: EWidgetType.Button, Label: "Button", Container: false, Size: [75, 23], Events: ["click"], Component: Control(WinButton),
		Props: [
			Text("Button"), Prop("Default", "Default button", EPropKind.Boolean, false), Enabled,
			Prop("CausesValidation", "Validates its container", EPropKind.Boolean, false),
			{ ...Prop("DialogResult", "Dialog result", EPropKind.Choice, EDialogResult.None), Choices: DialogResults },
		],
		CreateController: (node) => UseControl(new CSButtonController({ Label: P(node).text("Text"), IsDefault: P(node).flag("Default"), Enabled: P(node).flag("Enabled") })),
	})
	.Register({
		Type: EWidgetType.CheckBox, Label: "Check box", Container: false, Size: [120, 17], Events: ["change"], Component: Control(WinCheckBox),
		Props: [Text("Check box"), Prop("Checked", "Checked", EPropKind.Boolean, false), Prop("ThreeState", "Three states", EPropKind.Boolean, false), Enabled],
		CreateController: (node) => {
			const p = P(node);
			return UseControl(new CSCheckBoxController({ Label: p.text("Text"), State: p.flag("Checked") ? ECheckState.Checked : ECheckState.Unchecked, ThreeState: p.flag("ThreeState"), Enabled: p.flag("Enabled") }));
		},
	})
	.Register({
		Type: EWidgetType.RadioGroup, Label: "Radio buttons", Container: false, Size: [120, 44], Events: ["change"], Component: Control(WinRadioGroup),
		Props: [Prop("Options", "Options", EPropKind.Items, ["Option 1", "Option 2"]), Prop("Selected", "Selected option", EPropKind.Text, "Option 1"), Enabled],
		CreateController: (node) => {
			const p = P(node);
			const options = p.lines("Options");
			return UseControl(new CSRadioGroupController({ Options: options.map((o) => ({ Value: o, Label: o })), Value: options.includes(p.text("Selected")) ? p.text("Selected") : null, Enabled: p.flag("Enabled") }));
		},
	})
	.Register({
		Type: EWidgetType.TextBox, Label: "Text box", Container: false, Size: [150, 21], Events: ["change"], Component: Control(WinTextBox),
		Props: [Text(""), Prop("Placeholder", "Placeholder", EPropKind.Text, ""), Prop("MaxLength", "Max length (0 = none)", EPropKind.Number, 0), Prop("ReadOnly", "Read only", EPropKind.Boolean, false), Prop("Password", "Password", EPropKind.Boolean, false), Prop("Multiline", "Multiline", EPropKind.Boolean, false), Enabled],
		CreateController: (node) => {
			const p = P(node);
			return UseControl(new CSTextBoxController({
				Value: p.text("Text"), Placeholder: p.text("Placeholder"), MaxLength: p.number("MaxLength") > 0 ? p.number("MaxLength") : Infinity,
				ReadOnly: p.flag("ReadOnly"), Password: p.flag("Password"), Multiline: p.flag("Multiline"), Enabled: p.flag("Enabled"),
			}));
		},
	})
	.Register({
		Type: EWidgetType.Spinner, Label: "Spinner", Container: false, Size: [70, 21], Events: ["change"], Component: Control(WinSpinner),
		Props: [...Range(0), Prop("Step", "Step", EPropKind.Number, 1), Enabled],
		CreateController: (node) => {
			const p = P(node);
			return UseControl(new CSSpinnerController({ Min: p.number("Min"), Max: p.number("Max"), Step: p.number("Step"), Value: p.number("Value"), Enabled: p.flag("Enabled") }));
		},
	})
	.Register({
		Type: EWidgetType.ComboBox, Label: "Combo box", Container: false, Size: [140, 21], Events: ["change"], Component: ComboBoxView,
		Props: [Prop("Options", "Options", EPropKind.Items, ["Item 1", "Item 2"]), Prop("Selected", "Selected index", EPropKind.Number, 0), Enabled],
		CreateController: (node) => {
			const p = P(node);
			return UseControl(new CSComboBoxController({ Options: p.lines("Options").map((o) => ({ Value: o, Label: o })), SelectedIndex: p.number("Selected"), Enabled: p.flag("Enabled") }));
		},
	})
	.Register({
		Type: EWidgetType.ProgressBar, Label: "Progress bar", Container: false, Size: [160, 17], Events: ["complete"], Component: Control(WinProgressBar),
		Props: [...Range(50), Prop("Marquee", "Marquee", EPropKind.Boolean, false), { ...Prop("Variant", "Variant (boot: the XP start-up capsule)", EPropKind.Choice, "default"), Choices: ["default", "boot"] }],
		CreateController: (node) => {
			const p = P(node);
			return UseControl(new CSProgressBarController({ Min: p.number("Min"), Max: p.number("Max"), Value: p.number("Value"), Marquee: p.flag("Marquee"), Variant: p.text("Variant") }));
		},
	})
	.Register({ Type: EWidgetType.Toast, Label: "Toast", Container: false, Size: [320, 200], Events: [], Props: [], Component: Control(WinToast), CreateController: () => UseControl(new CSToastController()) })
	.Register({
		Type: EWidgetType.DevConsole, Label: "Developer console", Group: "Developer", Container: false, Size: [800, 500], Events: ["submit", "close"], Props: [],
		Component: Control(WinDevConsole), CreateController: () => UseControl(new CSDevConsoleController()),
	})
	.Register({
		Type: EWidgetType.StatOverlay, Label: "Stat overlay", Group: "Developer", Container: false, Size: [800, 500], Events: [], Props: [],
		Component: Control(WinStatOverlay), CreateController: () => UseControl(new CSStatOverlayController()),
	})
	.Register({
		Type: EWidgetType.FrameTrack, Label: "Frames track", Group: "Profiler", Container: false, Size: [800, 80], Events: ["select"], Props: [],
		Component: Control(WinFrameTrack), CreateController: () => UseControl(new CSFrameTrackController()),
	})
	.Register({
		Type: EWidgetType.TimingView, Label: "Timing view", Group: "Profiler", Container: false, Size: [800, 400], Events: ["select", "view"], Props: [],
		Component: Control(WinTimingView), CreateController: () => UseControl(new CSTimingViewController()),
	})
	.Register({
		Type: EWidgetType.LineChart, Label: "Line chart", Group: "Profiler", Container: false, Size: [600, 180], Events: [], Props: [],
		Component: Control(WinLineChart), CreateController: () => UseControl(new CSLineChartController()),
	})
	.Register({
		Type: EWidgetType.Slider, Label: "Slider", Container: false, Size: [160, 30], Events: ["change"], Component: Control(WinSlider),
		Props: [...Range(50), Prop("Step", "Step", EPropKind.Number, 1), Enabled],
		CreateController: (node) => {
			const p = P(node);
			return UseControl(new CSSliderController({ Min: p.number("Min"), Max: p.number("Max"), Step: p.number("Step"), Value: p.number("Value"), Enabled: p.flag("Enabled") }));
		},
	})
	.Register({
		Type: EWidgetType.Joystick, Label: "Stick (touch)", Container: false, Size: [140, 140], Events: ["move", "release"], Component: Control(WinJoystick),
		Props: [Prop("DeadZone", "Dead zone (0..1)", EPropKind.Number, 0.1), Enabled],
		CreateController: (node) => UseControl(new CSJoystickController({ DeadZone: P(node).number("DeadZone"), Enabled: P(node).flag("Enabled") })),
	})
	.Register({
		Type: EWidgetType.GameButton, Label: "Game button (touch)", Container: false, Size: [72, 72], Events: ["press", "release", "click"], Component: Control(WinGameButton),
		Props: [Text("A"), Enabled],
		CreateController: (node) => UseControl(new CSGameButtonController({ Label: P(node).text("Text"), Enabled: P(node).flag("Enabled") })),
	})
	.Register({
		Type: EWidgetType.ListBox, Label: "List box", Container: false, Size: [180, 120], Events: ["selection-change", "activate"], Component: ListBoxView,
		Props: [Prop("FitContent", "Fit contents (wrap text and grow)", EPropKind.Boolean, false), Prop("Header", "Header", EPropKind.Text, "Name"), Prop("Items", "Items", EPropKind.Lines, ["Item 1", "Item 2", "Item 3"]), Enabled],
		CreateController: (node) => UseControl(new CSListViewController({ Items: P(node).lines("Items").map((item) => ({ text: item })), SelectionMode: ESelectionMode.Single, Enabled: P(node).flag("Enabled") })),
	})
	.Register({
		Type: EWidgetType.StatusBar, Label: "Status bar", Container: false, Size: [300, 22], Events: [], Component: Control(WinStatusBar),
		Props: [Prop("Panels", "Panels", EPropKind.Lines, ["Ready"])],
		CreateController: (node) => UseControl(new CSStatusBarController({ Panels: P(node).lines("Panels").map((panel) => ({ Text: panel })) })),
	})
	.Register({
		Type: EWidgetType.MenuBar, Label: "Menu bar", Container: false, Size: [320, 28], Events: ["invoke", "open-change", "check-change"],
		Props: [], Component: Control(WinMenuBar),
		CreateController: () => UseControl(new CSMenuController({ Items: [] })),
	});

//#endregion

// Every Quasar component is a widget type too: available to every document, loaded only when one is shown.
/** What a solution tree shows in the designer before a tool gives it a project. */
const SampleSolution: FSolutionTreeNode[] = [{
	Id: "s", Label: "Solution 'Game' (1 project)", Kind: "Solution", Children: [{
		Id: "p:main", Label: "Game", Kind: "Project", Children: [
			{ Id: "d:Content", Label: "Content", Kind: "Folder", Children: [{ Id: "f:Content/Menu.ui.json", Label: "Menu.ui.json", Kind: "File", Children: [] }] },
			{ Id: "f:Main.ts", Label: "Main.ts", Kind: "File", Children: [] },
		],
	}],
}];

BuiltInWidgets.Register({
	Type: EWidgetType.SolutionTree, Label: "Solution tree", Container: false, Size: [240, 320], Component: Control(WinSolutionTree),
	Events: ["selection-change", "activate", "rename", "delete", "copy", "cut", "paste", "move", "drop-copy", "undo", "redo", "context-menu", "expand-change"],
	Props: [Enabled, Prop("Nodes", "Nodes (JSON: Id, Label, Kind, Children)", EPropKind.Json, SampleSolution as unknown as FPropValue), Prop("RowHeight", "Row height, px", EPropKind.Number, 22)],
	CreateController: (node) => UseControl(new CSSolutionTreeController({
		Nodes: node.Props["Nodes"] as unknown as FSolutionTreeNode[], Expanded: ["s", "p:main"], RowHeight: P(node).number("RowHeight"), Enabled: P(node).flag("Enabled"),
	})),
});

/** A table editor's columns, as Visual Studio's resource editor has them. */
const SampleColumns: FDataGridColumn[] = [
	{ Key: "Name", Label: "Name", Width: 200, Editable: true },
	{ Key: "Value", Label: "Value", Width: 280, Editable: true, Multiline: true },
	{ Key: "Comment", Label: "Comment", Width: 220, Editable: true },
];

BuiltInWidgets.Register({
	Type: EWidgetType.DataGrid, Label: "Data grid", Container: false, Size: [520, 260], Component: Control(WinDataGrid),
	Events: ["selection-change", "cell-edit", "row-add", "delete-rows", "copy", "paste", "activate", "sort-change", "undo", "redo"],
	Props: [
		Enabled, Prop("Columns", "Columns (JSON: Key, Label, Width, Editable, Multiline)", EPropKind.Json, SampleColumns as unknown as FPropValue),
		Prop("RowHeight", "Row height, px", EPropKind.Number, 24), Prop("AllowAdd", "A last row that adds a row", EPropKind.Boolean, true),
	],
	CreateController: (node) => UseControl(new CSDataGridController({
		Columns: node.Props["Columns"] as unknown as FDataGridColumn[], Rows: [], RowHeight: P(node).number("RowHeight"), AllowAdd: P(node).flag("AllowAdd"), Enabled: P(node).flag("Enabled"),
	})),
});

for (const definition of QuasarWidgets()) BuiltInWidgets.Register(definition);

/** @deprecated Use FPropDefinition. */
export type { FPropDefinition as PropDefinition };

/** @deprecated Use FWidgetDefinition. */
export type { FWidgetDefinition as WidgetDefinition };

export { CSWidgetRegistry as WidgetRegistry };

/** @deprecated Use EWidgetType. */
export { EWidgetType as WidgetType };

/** @deprecated Use EPropKind. */
export { EPropKind as PropKind };
