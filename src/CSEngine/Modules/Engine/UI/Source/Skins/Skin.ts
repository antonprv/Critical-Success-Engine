// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** States a part can be styled in. The value is what skin files store. */
export const enum ESkinState {
	Normal = "normal",
	Hover = "hover",
	Pressed = "pressed",
	Focused = "focused",
	Disabled = "disabled",
	Checked = "checked",
	Mixed = "mixed",
	Selected = "selected",
	Default = "default",
	Inactive = "inactive",
}

/** Every skinnable piece of the toolkit. */
export const enum ESkinPart {
	Desktop = "desktop",
	Window = "window",
	TitleBar = "titlebar",
	TitleButton = "title-button",
	CloseButton = "close-button",
	Panel = "panel",
	Label = "label",
	Button = "button",
	CheckBox = "checkbox",
	Radio = "radio",
	TextBox = "textbox",
	SpinnerButton = "spinner-button",
	ComboBox = "combobox",
	ComboList = "combo-list",
	ProgressTrack = "progress-track",
	ProgressFill = "progress-fill",
	SliderTrack = "slider-track",
	SliderThumb = "slider-thumb",
	Tab = "tab",
	TabPage = "tab-page",
	MenuBar = "menubar",
	Menu = "menu",
	MenuItem = "menu-item",
	ListView = "listview",
	ListRow = "list-row",
	Tree = "tree",
	ScrollTrack = "scroll-track",
	ScrollThumb = "scroll-thumb",
	ToolbarButton = "toolbar-button",
	StatusBar = "statusbar",
	Taskbar = "taskbar",
	TaskButton = "task-button",
	Tooltip = "tooltip",
	GroupBox = "groupbox",
	MessageBox = "messagebox",
}

export type FBox4 = [top: number, right: number, bottom: number, left: number];

/** A 9-slice sprite: corners keep their size, edges and the centre stretch (or tile) to fit. */
export interface FSkinSprite {
	/** Any image URL; uploaded images are stored as data URLs. */
	Image: string;
	/** Where to cut the image, in image pixels. */
	Slice: FBox4;
	/** How thick the drawn border is, in screen pixels; defaults to Slice. */
	Border?: FBox4;
	/** Draw the centre of the image too (default true). */
	Fill?: boolean;
	Repeat?: "stretch" | "round" | "repeat";
}

export interface FPartStyle {
	Sprite?: FSkinSprite;
	Background?: string;
	TextColor?: string;
	Font?: string;
	FontSize?: number;
	Padding?: FBox4;
	Radius?: number;
	MinHeight?: number;
	Shadow?: string;
}

export type FSkinParts = Partial<Record<ESkinPart, Partial<Record<ESkinState, FPartStyle>>>>;

/** A look applied on top of a theme: per part and state, any of sprite, colours, font, spacing. */
export interface FSkin {
	Id: string;
	Name: string;
	Font?: string;
	TextColor?: string;
	/** Background of the skinned area (and of a desktop inside it). */
	Desktop?: string;
	/** Opacity (0..1) and backdrop blur (px) of the desktop fill, drawn by a canvas whose Fill is "skin". */
	DesktopOpacity?: number;
	DesktopBlur?: number;
	Parts: FSkinParts;
}

interface FSkinPartDefinition {
	Label: string;
	/** Selector per state; Normal is the part itself. */
	States: Partial<Record<ESkinState, string>>;
	/** The theme draws symbols with ::before/::after (check marks, title bar glyphs): a sprite replaces them. */
	Glyphs?: boolean;
}

const Part = (Label: string, States: Partial<Record<ESkinState, string>>, Glyphs = false): FSkinPartDefinition => ({ Label, States, Glyphs });

export const PartInfo: Record<ESkinPart, FSkinPartDefinition> = {
	[ESkinPart.Desktop]: Part("Desktop", { [ESkinState.Normal]: ".win-desktop" }),
	[ESkinPart.Window]: Part("Window frame", { [ESkinState.Normal]: ".win-window", [ESkinState.Inactive]: ".win-window.win-window--inactive" }),
	[ESkinPart.TitleBar]: Part("Title bar", { [ESkinState.Normal]: ".win-window__titlebar", [ESkinState.Inactive]: ".win-window--inactive .win-window__titlebar" }),
	[ESkinPart.TitleButton]: Part("Title bar button", { [ESkinState.Normal]: ".win-window__button", [ESkinState.Hover]: ".win-window__button:hover", [ESkinState.Pressed]: ".win-window__button:active", [ESkinState.Disabled]: ".win-window__button:disabled" }, true),
	[ESkinPart.CloseButton]: Part("Close button", { [ESkinState.Normal]: ".win-window__button.win-window__button--close", [ESkinState.Hover]: ".win-window__button.win-window__button--close:hover", [ESkinState.Pressed]: ".win-window__button.win-window__button--close:active" }, true),
	[ESkinPart.Panel]: Part("Window body", { [ESkinState.Normal]: ".win-window__body" }),
	[ESkinPart.Label]: Part("Label", { [ESkinState.Normal]: ".win-layout__label" }),
	[ESkinPart.Button]: Part("Button", {
		[ESkinState.Normal]: ".win-button", [ESkinState.Hover]: ".win-button.win-button--hovered", [ESkinState.Pressed]: ".win-button.win-button--pressed",
		[ESkinState.Focused]: ".win-button.win-button--focused", [ESkinState.Disabled]: ".win-button:disabled", [ESkinState.Default]: ".win-button.win-button--default",
	}),
	[ESkinPart.CheckBox]: Part("Check box", {
		[ESkinState.Normal]: ".win-checkbox__box", [ESkinState.Checked]: '.win-checkbox__box[aria-checked="true"]', [ESkinState.Mixed]: '.win-checkbox__box[aria-checked="mixed"]',
		[ESkinState.Focused]: ".win-checkbox__box:focus-visible", [ESkinState.Disabled]: ".win-checkbox--disabled .win-checkbox__box",
	}, true),
	[ESkinPart.Radio]: Part("Radio button", { [ESkinState.Normal]: ".win-radio__dot", [ESkinState.Checked]: '.win-radio__dot[aria-checked="true"]', [ESkinState.Disabled]: ".win-radio--disabled .win-radio__dot" }, true),
	[ESkinPart.TextBox]: Part("Text box", { [ESkinState.Normal]: ".win-textbox", [ESkinState.Focused]: ".win-textbox:focus", [ESkinState.Disabled]: ".win-textbox:disabled" }),
	[ESkinPart.SpinnerButton]: Part("Spinner button", { [ESkinState.Normal]: ".win-spinner__button", [ESkinState.Pressed]: ".win-spinner__button:active" }, true),
	[ESkinPart.ComboBox]: Part("Combo box", { [ESkinState.Normal]: ".win-combobox", [ESkinState.Focused]: ".win-combobox:focus", [ESkinState.Disabled]: '.win-combobox[aria-disabled="true"]' }),
	[ESkinPart.ComboList]: Part("Combo box list", { [ESkinState.Normal]: ".win-combobox__list", [ESkinState.Selected]: '.win-combobox__option[aria-selected="true"]' }),
	[ESkinPart.ProgressTrack]: Part("Progress bar", { [ESkinState.Normal]: ".win-progress" }),
	[ESkinPart.ProgressFill]: Part("Progress fill", { [ESkinState.Normal]: ".win-progress__fill" }),
	[ESkinPart.SliderTrack]: Part("Slider track", { [ESkinState.Normal]: ".win-slider__track" }),
	[ESkinPart.SliderThumb]: Part("Slider thumb", { [ESkinState.Normal]: ".win-slider__thumb", [ESkinState.Focused]: ".win-slider:focus .win-slider__thumb" }),
	[ESkinPart.Tab]: Part("Tab", { [ESkinState.Normal]: ".win-tab", [ESkinState.Hover]: ".win-tab:hover", [ESkinState.Selected]: ".win-tab.win-tab--selected", [ESkinState.Disabled]: '.win-tab[aria-disabled="true"]' }),
	[ESkinPart.TabPage]: Part("Tab page", { [ESkinState.Normal]: ".win-tabs__page" }),
	[ESkinPart.MenuBar]: Part("Menu bar", { [ESkinState.Normal]: ".win-menubar" }),
	[ESkinPart.Menu]: Part("Menu", { [ESkinState.Normal]: ".win-menu" }),
	[ESkinPart.MenuItem]: Part("Menu item", { [ESkinState.Normal]: ".win-menu__item", [ESkinState.Hover]: ".win-menu__item.win-menu__item--highlighted", [ESkinState.Disabled]: ".win-menu__item.win-menu__item--disabled" }),
	[ESkinPart.ListView]: Part("List", { [ESkinState.Normal]: ".win-listview" }),
	[ESkinPart.ListRow]: Part("List row", { [ESkinState.Normal]: ".win-listview__row", [ESkinState.Selected]: ".win-listview__row.win-listview__row--selected" }),
	[ESkinPart.Tree]: Part("Tree", { [ESkinState.Normal]: ".win-tree" }),
	[ESkinPart.ScrollTrack]: Part("Scroll bar", { [ESkinState.Normal]: ".win-scrollbar" }),
	[ESkinPart.ScrollThumb]: Part("Scroll thumb", { [ESkinState.Normal]: ".win-scrollbar__thumb" }),
	[ESkinPart.ToolbarButton]: Part("Toolbar button", { [ESkinState.Normal]: ".win-toolbar__button", [ESkinState.Hover]: ".win-toolbar__button:hover:not(:disabled)", [ESkinState.Pressed]: ".win-toolbar__button.win-toolbar__button--pressed", [ESkinState.Disabled]: ".win-toolbar__button:disabled" }),
	[ESkinPart.StatusBar]: Part("Status bar", { [ESkinState.Normal]: ".win-statusbar" }),
	[ESkinPart.Taskbar]: Part("Taskbar", { [ESkinState.Normal]: ".win-taskbar" }),
	[ESkinPart.TaskButton]: Part("Taskbar button", { [ESkinState.Normal]: ".win-taskbar__button", [ESkinState.Selected]: ".win-taskbar__button.win-taskbar__button--active" }),
	[ESkinPart.Tooltip]: Part("Tooltip", { [ESkinState.Normal]: ".win-tooltip" }),
	[ESkinPart.GroupBox]: Part("Group box", { [ESkinState.Normal]: ".win-groupbox" }),
	[ESkinPart.MessageBox]: Part("Message box", { [ESkinState.Normal]: ".win-messagebox__dialog" }),
};

export const SkinParts = Object.keys(PartInfo) as ESkinPart[];

export function EmptySkin(): FSkin {
	return { Id: "custom", Name: "Custom", Parts: {} };
}

export function SkinClass(skin: FSkin): string {
	return `win-skin--${skin.Id.toLowerCase().replace(/[^a-z0-9-]/g, "-")}`;
}

//#region CSS

/** A value can't end its declaration or rule, or open markup. */
const Css = (value: string): string => value.replace(/[;{}<>\\\r\n]/g, "");
/** An image URL can't leave its url("...") either (";" stays: data URLs need it, and it is harmless inside quotes). */
const Url = (value: string): string => value.replace(/["\\{}<>\r\n]/g, "");
const Px = (box: FBox4): string => box.map((v) => `${v}px`).join(" ");

function Declarations(style: FPartStyle): string[] {
	const out: string[] = [];
	if (style.Sprite) {
		const sprite = style.Sprite;
		const border = sprite.Border ?? sprite.Slice;
		const fill = sprite.Fill === false ? "" : " fill";
		out.push("border-style: solid", `border-width: ${Px(border)}`, `border-image: url("${Url(sprite.Image)}") ${sprite.Slice.join(" ")}${fill} / ${Px(border)} / 0 ${sprite.Repeat ?? "stretch"}`);
		out.push("box-shadow: none", "clip-path: none");
		if (style.Background === undefined) out.push("background: transparent");
	}
	if (style.Background !== undefined) out.push(`background: ${Css(style.Background)}`);
	if (style.TextColor !== undefined) out.push(`color: ${Css(style.TextColor)}`);
	if (style.Font !== undefined) out.push(`font-family: ${Css(style.Font)}`);
	if (style.FontSize !== undefined) out.push(`font-size: ${style.FontSize}px`);
	if (style.Padding !== undefined) out.push(`padding: ${Px(style.Padding)}`);
	if (style.Radius !== undefined) out.push(`border-radius: ${style.Radius}px`);
	if (style.MinHeight !== undefined) out.push(`min-height: ${style.MinHeight}px`);
	if (style.Shadow !== undefined) out.push(`box-shadow: ${Css(style.Shadow)}`);
	return out;
}

const Rule = (selector: string, declarations: string[]): string => `${selector} { ${declarations.map((d) => `${d};`).join(" ")} }\n`;

/**
 * The CSS for a skin, scoped to elements with the classes `win-skin` and SkinClass(skin). The skin class is repeated so
 * every rule is one class more specific than any kit or theme rule: a skin always wins.
 */
export function GenerateSkinCss(skin: FSkin): string {
	const scope = `.win-skin.${SkinClass(skin)}.${SkinClass(skin)}`;
	let css = "";
	const root: string[] = [];
	if (skin.Font !== undefined) root.push(`font-family: ${Css(skin.Font)}`);
	if (skin.TextColor !== undefined) root.push(`color: ${Css(skin.TextColor)}`);
	if (root.length > 0) css += Rule(scope, root);
	if (skin.Desktop !== undefined) {
		// The layout itself paints nothing: a canvas with Fill "skin" draws the desktop (with opacity and blur) from these variables.
		css += Rule(scope, [`--skin-desktop: ${Css(skin.Desktop)}`, `--skin-desktop-opacity: ${skin.DesktopOpacity ?? 1}`, `--skin-desktop-blur: ${skin.DesktopBlur ?? 0}px`]);
		css += Rule(`${scope} .win-desktop`, [`background: ${Css(skin.Desktop)}`]);
	}

	for (const part of SkinParts) {
		const states = skin.Parts[part];
		const definition = PartInfo[part];
		for (const [state, selector] of Object.entries(definition.States) as [ESkinState, string][]) {
			const style = states?.[state];
			if (!style) continue;
			const declarations = Declarations(style);
			if (declarations.length > 0) css += Rule(`${scope} ${selector}`, declarations);
			if (style.Sprite && definition.Glyphs) css += Rule(`${scope} ${selector}::before, ${scope} ${selector}::after`, ["display: none"]);
		}
	}
	return css;
}

//#endregion

//#region files

class SkinError extends Error {
	public constructor(reason: string) {
		super(`Not a skin file: ${reason}`);
	}
}

const IsObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const IsBox = (value: unknown): value is FBox4 => Array.isArray(value) && value.length === 4 && value.every((v) => typeof v === "number");
const Repeats = ["stretch", "round", "repeat"];

function ReadSprite(raw: unknown): FSkinSprite | undefined {
	if (!IsObject(raw) || typeof raw["Image"] !== "string" || !IsBox(raw["Slice"])) return undefined;
	const sprite: FSkinSprite = { Image: raw["Image"], Slice: raw["Slice"] };
	if (IsBox(raw["Border"])) sprite.Border = raw["Border"];
	if (typeof raw["Fill"] === "boolean") sprite.Fill = raw["Fill"];
	if (Repeats.includes(raw["Repeat"] as string)) sprite.Repeat = raw["Repeat"] as NonNullable<FSkinSprite["Repeat"]>;
	return sprite;
}

function ReadStyle(raw: Record<string, unknown>): FPartStyle {
	const style: FPartStyle = {};
	const sprite = ReadSprite(raw["Sprite"]);
	if (sprite) style.Sprite = sprite;
	for (const key of ["Background", "TextColor", "Font", "Shadow"] as const) if (typeof raw[key] === "string") style[key] = raw[key];
	for (const key of ["FontSize", "Radius", "MinHeight"] as const) if (typeof raw[key] === "number") style[key] = raw[key];
	if (IsBox(raw["Padding"])) style.Padding = raw["Padding"];
	return style;
}

/** Checks a parsed skin object, keeping only known parts, states and correctly typed fields. Throws when it isn't a skin. */
export function ValidateSkin(raw: unknown): FSkin {
	if (!IsObject(raw) || typeof raw["Id"] !== "string" || typeof raw["Name"] !== "string" || !IsObject(raw["Parts"])) throw new SkinError("missing Id, Name or Parts");
	const skin: FSkin = { Id: raw["Id"], Name: raw["Name"], Parts: {} };
	for (const key of ["Font", "TextColor", "Desktop"] as const) if (typeof raw[key] === "string") skin[key] = raw[key];
	for (const key of ["DesktopOpacity", "DesktopBlur"] as const) if (typeof raw[key] === "number") skin[key] = raw[key];

	for (const [part, rawStates] of Object.entries(raw["Parts"])) {
		const definition = PartInfo[part as ESkinPart] as FSkinPartDefinition | undefined;
		if (!definition) continue;
		const states: Partial<Record<ESkinState, FPartStyle>> = {};
		for (const [state, rawStyle] of Object.entries(IsObject(rawStates) ? rawStates : {})) {
			if (definition.States[state as ESkinState] && IsObject(rawStyle)) states[state as ESkinState] = ReadStyle(rawStyle);
		}
		skin.Parts[part as ESkinPart] = states;
	}
	return skin;
}

export function ParseSkin(text: string): FSkin {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		throw new SkinError("not JSON");
	}
	return ValidateSkin(raw);
}

//#endregion

/** @deprecated Use ESkinState. */
export { ESkinState as SkinState };

/** @deprecated Use ESkinPart. */
export { ESkinPart as SkinPart };

/** @deprecated Use FBox4. */
export type { FBox4 as Box4 };

/** @deprecated Use FSkinSprite. */
export type { FSkinSprite as SkinSprite };

/** @deprecated Use FPartStyle. */
export type { FPartStyle as PartStyle };

/** @deprecated Use FSkinParts. */
export type SkinParts = FSkinParts;

/** @deprecated Use FSkin. */
export type { FSkin as Skin };
