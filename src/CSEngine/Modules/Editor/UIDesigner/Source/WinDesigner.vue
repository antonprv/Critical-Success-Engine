<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import PalettePreview from "./PalettePreview.vue";
import type { ComponentBundle } from "@cse/ui";
import { WinNativeFrame } from "@cse/ui";
import { TaskCompletionSource, type Task } from "@cse/task";
import { FMath } from "@cse/fastmath";
import type { CodeSession } from "./Code/CodeSession";
import WinCodeEditor from "./Code/WinCodeEditor.vue";
import { IsClickThrough } from "@cse/ui";
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, shallowRef, watch, watchEffect } from "vue";
import { CheckBoxController, CheckState } from "@cse/ui";
import { ComboBoxController } from "@cse/ui";
import { MenuController, type MenuItem } from "@cse/ui";
import { SplitterController } from "@cse/ui";
import { StatusBarController } from "@cse/ui";
import { ToolbarController } from "@cse/ui";
import { UsePointerTracking } from "@cse/ui";
import { AllKits, KitLabels } from "@cse/ui";
import { DefaultTailwindTheme, DefaultToolTheme, RememberedTheme, RememberTheme, TailwindAccents, TailwindNeutrals, ToolThemes, WinKit, type TailwindTheme, type ToolTheme } from "@cse/ui";
import { AllThemes, WinTheme } from "@cse/ui";
import { UseControl } from "@cse/ui";
import { WinComboBox } from "@cse/ui";
import { WinMenuBar } from "@cse/ui";
import { WinSplitter } from "@cse/ui";
import { WinStatusBar } from "@cse/ui";
import { WinSwitch } from "@cse/ui";
import { WinThemeProvider } from "@cse/ui";
import { WinToolbar } from "@cse/ui";
import { ParseSkin, PartInfo, SkinPart, SkinParts, SkinState, type Box4, type PartStyle, type SkinSprite } from "@cse/ui";
import { SkinPresets } from "@cse/ui";
import { AnchorMode } from "@cse/ui";
import { DesignerController, DesignerMode, type DragHandle } from "./DesignerController";
import type { ProjectSession } from "./Project";
import WinProjectPanel from "./WinProjectPanel.vue";
import { PropKind, SerializeLayout, type LayoutNode, type PropDefinition, type UiLayout } from "@cse/ui";
import { UiDocument } from "@cse/ui";
import { UiScriptRegistry } from "@cse/ui";
import { DialogService } from "@cse/ui";
import { BuiltInWidgets, GroupOf, PaletteOrder, ToolkitGroup, type WidgetRegistry } from "@cse/ui";
import { WinDialogHost } from "@cse/ui";
import { GenerateGraphScript, GraphClassName } from "./GraphCodegen";
import { WinLayoutView } from "@cse/ui";
import WinNodeEditor from "./WinNodeEditor.vue";
import WinQuasarInspector from "./WinQuasarInspector.vue";
import WinDock from "./WinDock.vue";
import { Locate, PlaceDock, RemoveDock, type DockItem, type DockZone } from "@cse/ui";
import type { PlayerHostApi, PlayerLaunch } from "./UiPlayer";

/** controller: the designer to show (made here when not given); project: the project its documents belong to (the desktop app). */
const props = defineProps<{ layout?: UiLayout; scripts?: UiScriptRegistry; widgets?: WidgetRegistry; componentBundle?: ComponentBundle; controller?: DesignerController; project?: ProjectSession; code?: CodeSession; menuTarget?: string; menuExtensions?: MenuItem[]; embeddedTheme?: ToolTheme; browseProjectOnly?: boolean; }>();
const emit = defineEmits<{ embeddedThemeChange: [index: number]; menuCommand: [id: string]; }>();

const WidgetMime = "application/x-win-widget";
const registry = props.scripts ?? new UiScriptRegistry();
const widgets = props.widgets ?? BuiltInWidgets;
const designer = UseControl(props.controller ?? new DesignerController(props.layout, widgets));
defineExpose({ designer });

const message = ref("Ready");

/** Where the code editor sits: a tab of its own, or beside the design (any side), with a splitter between. Kept between runs. */
type CodePlace = "tab" | "right" | "left" | "bottom" | "top";
const CodePlaces: { Id: CodePlace; Label: string; }[] = [
	{ Id: "tab", Label: "Code as a &tab" }, { Id: "right", Label: "Code on the &right" }, { Id: "left", Label: "Code on the &left" },
	{ Id: "bottom", Label: "Code &below" }, { Id: "top", Label: "Code &above" },
];
const CodePlaceKey = "cse.designer.code-place";
function KeptCodePlace(): CodePlace {
	try {
		const kept = localStorage.getItem(CodePlaceKey);
		return CodePlaces.find((place) => place.Id === kept)?.Id ?? "tab";
	} catch {
		return "tab";
	}
}
const codePlace = ref<CodePlace>(KeptCodePlace());
/** The code's side panel: a splitter towards the design (the far side - right, below - shrinks moving towards it). */
const codeNear = UseControl(new SplitterController({ Size: 420, Min: 200, Max: 1400 }));
const codeFar = UseControl(new SplitterController({ Size: 420, Min: 200, Max: 1400, Reverse: true }));
/** Saved arrangements of the side panels. Chosen from the View menu. */
type ShellPreset = "design" | "code" | "nodes" | "minimal" | "wide" | "float";
const ShellPresets: { Id: ShellPreset; Label: string; }[] = [
	{ Id: "design", Label: "Design" }, { Id: "code", Label: "Code" }, { Id: "nodes", Label: "Nodes" },
	{ Id: "minimal", Label: "Minimal" }, { Id: "wide", Label: "Wide" }, { Id: "float", Label: "Floating" },
];
const ShellKey = "cse.designer.shell";
function KeptShell(): ShellPreset {
	try {
		const kept = localStorage.getItem(ShellKey);
		return ShellPresets.find((preset) => preset.Id === kept)?.Id ?? "design";
	} catch {
		return "design";
	}
}
const shell = ref<ShellPreset>(KeptShell());

let buildSerial = 0;
function DockPanel(name: string, title: string, extra: Record<string, unknown> = {}): DockItem {
	return { Name: name, Type: "panel", Props: { Title: title, Views: name === "palette" ? ["list", "tiles", "columns"] : [], ...extra } };
}
function DockSplit(axis: "horizontal" | "vertical", children: DockItem[], weights: number[]): DockItem {
	buildSerial += 1;
	return { Name: `Dock${buildSerial}`, Type: "split", Props: { Axis: axis, Weights: weights }, Children: children };
}
function BuildShellTree(preset: ShellPreset, hasProject: boolean): DockItem {
	buildSerial = 0;
	const palette = DockPanel("palette", "Palette");
	const hierarchy = DockPanel("hierarchy", "Hierarchy");
	const project = DockPanel("project", "Project");
	const center = DockPanel("center", "Canvas");
	const properties = DockPanel("properties", "Properties");
	const leftStack = hasProject
		? DockSplit("vertical", [palette, hierarchy, project], [1.2, 0.7, 1.1])
		: DockSplit("vertical", [palette, hierarchy], [1.2, 0.8]);
	if (preset === "design") return DockSplit("horizontal", [leftStack, center, properties], [1, 4, 1.2]);
	if (preset === "nodes") {
		const components = DockPanel("hierarchy", "Components");
		const documents = DockPanel("project", "Documents");
		const side = hasProject ? DockSplit("vertical", [components, documents], [1, 1]) : components;
		return DockSplit("horizontal", [side, center, properties], [1, 4, 1.2]);
	}
	if (preset === "wide") return DockSplit("horizontal", [center, properties], [4, 1.2]);
	if (preset === "code" || preset === "minimal") return center;
	const floatPanels: DockItem[] = [
		{ ...palette, Props: { ...palette.Props, X: 12, Y: 12, Z: 3 } },
		{ ...hierarchy, Props: { ...hierarchy.Props, X: 260, Y: 12, Z: 2 } },
		...(hasProject ? [{ ...project, Props: { ...project.Props, X: 248, Y: 12, Z: 1 } }] : []),
		{ ...center, Props: { ...center.Props, X: 12, Y: 200, Z: 1 } },
		{ ...properties, Props: { ...properties.Props, X: 520, Y: 12, Z: 2 } },
	];
	return { Name: "DockFloat", Type: "float", Props: {}, Children: floatPanels };
}
function CloneDock(node: DockItem): DockItem {
	const props = node.Type === "panel" ? node.Props : { ...node.Props };
	if (Array.isArray(node.Props["Weights"])) props["Weights"] = [...(node.Props["Weights"] as number[])];
	const clone: DockItem = { Name: node.Name, Type: node.Type, Props: props };
	if (node.Children) clone.Children = node.Children.map(CloneDock);
	return clone;
}
function PrunePanels(node: DockItem, remove: Set<string>): DockItem | null {
	if (node.Type === "panel") return remove.has(node.Name) ? null : node;
	const original = node.Children ?? [];
	const kept: { child: DockItem; index: number; }[] = [];
	for (let index = 0; index < original.length; index++) {
		const pruned = PrunePanels(original[index]!, remove);
		if (pruned !== null) kept.push({ child: pruned, index });
	}
	if (kept.length === 0) return null;
	if (node.Type === "float") return { ...node, Children: kept.map((entry) => entry.child) };
	if (kept.length === 1) return kept[0]!.child;
	const allWeights = Array.isArray(node.Props["Weights"]) ? (node.Props["Weights"] as number[]) : [];
	const weights = kept.map((entry) => allWeights[entry.index] ?? 1);
	return { ...node, Props: { ...node.Props, Weights: weights }, Children: kept.map((entry) => entry.child) };
}
function HasPanel(node: DockItem, name: string): boolean {
	if (node.Name === name) return true;
	return (node.Children ?? []).some((child) => HasPanel(child, name));
}

/** Nodes keeps the document's components and the project's documents beside the graph. */
function AttachNodesSides(tree: DockItem): DockItem {
	const components = DockPanel("hierarchy", "Components");
	const documents = DockPanel("project", "Documents");
	const side = props.project !== undefined ? DockSplit("vertical", [components, documents], [1, 1]) : components;
	return DockSplit("horizontal", [side, tree], [1, 4]);
}

function ReplaceDock(next: DockItem): void {
	dockRoot.Name = next.Name;
	dockRoot.Type = next.Type;
	dockRoot.Props = next.Props;
	if (next.Children) dockRoot.Children = next.Children;
	else delete dockRoot.Children;
}
const dockRoot = reactive<DockItem>(BuildShellTree(KeptShell(), props.project !== undefined));
let dockMoveSerial = 100;
function OnDockMove(source: string, target: string, zone: DockZone): void {
	PlaceDock(dockRoot, source, target, zone, `Dock${++dockMoveSerial}`);
}
function OnDockClose(name: string): void {
	RemoveDock(dockRoot, name);
}

/** Pins a panel to an edge as a tab, or puts it back in the dock. */
function OnEdge(name: string, edge: string): void {
	const place = Locate(dockRoot, name);
	if (!place) return;
	if (edge === "left" || edge === "bottom") place.node.Props["AutoHide"] = edge;
	else delete place.node.Props["AutoHide"];
	place.node.Props["Open"] = false;
}

/** Opens one edge tab's flyout. An empty name closes them. */
function OnOpenEdge(name: string): void {
	const walk = (node: DockItem): void => {
		const edge = node.Props["AutoHide"];
		if (edge === "left" || edge === "bottom") node.Props["Open"] = name !== "" && node.Name === name ? node.Props["Open"] !== true : false;
		for (const child of node.Children ?? []) walk(child);
	};
	walk(dockRoot);
}

const codeBeside = computed(() => props.code !== undefined && codePlace.value !== "tab");
const codeAcross = computed(() => codePlace.value === "top" || codePlace.value === "bottom");
const codeSplitter = computed(() => (codePlace.value === "right" || codePlace.value === "bottom" ? codeFar : codeNear));
const track = UsePointerTracking();
const openInput = ref<HTMLInputElement>();

//#region commands, menu, toolbar, status bar

function Download(fileName: string, text: string): void {
	const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
	const link = document.createElement("a");
	link.href = url;
	link.download = fileName;
	link.click();
	URL.revokeObjectURL(url);
	message.value = `Saved ${fileName}`;
}

/** Saves the layout and, when it has node scripting, the UiScript class generated from it: into the project (the desktop app), else as downloads. */
function Save(): void {
	if (props.project) {
		void props.project.Save(designer).then((result) => { message.value = result; });
		return;
	}
	Download(`${designer.Layout.Name || "layout"}.ui.json`, designer.Export());
	if ((designer.Layout.Graph?.Nodes.length ?? 0) > 0) Download(`${GraphClassName(designer.Layout)}.ts`, GenerateGraphScript(designer.Layout));
}

/** The centre shows the canvas or the node graph (with its generated code). */
const centerView = ref<"canvas" | "nodes" | "code">("canvas");
const displayRoot = computed(() => {
	const onCanvas = designer.Mode === DesignerMode.Design && centerView.value === "canvas";
	const detailsHidden = centerView.value === "code";
	if (onCanvas && !detailsHidden) return dockRoot;
	let tree = CloneDock(dockRoot);
	if (centerView.value === "nodes" && designer.Mode === DesignerMode.Design) {
		tree = PrunePanels(tree, new Set(["palette"]))!;
		if (!HasPanel(tree, "hierarchy")) tree = AttachNodesSides(tree);
	} else tree = PrunePanels(tree, new Set(["palette", "hierarchy", "project"])) ?? tree;
	if (detailsHidden) tree = PrunePanels(tree, new Set(["properties"])) ?? tree;
	return tree;
});
const generatedCode = computed(() => GenerateGraphScript(designer.Layout));
const showGeneratedCode = ref(false);

const NodesSideKey = "cse.designer.nodesSide";
const nodesSide = ref(true);
try {
	nodesSide.value = localStorage.getItem(NodesSideKey) !== "0";
} catch {
	// a browser that keeps nothing: the side stays
}

const Commands: Record<string, () => void> = {
	new: () => designer.New(),
	open: () => openInput.value!.click(),
	save: Save,
	undo: () => designer.Undo(),
	redo: () => designer.Redo(),
	duplicate: () => designer.Duplicate(),
	delete: () => designer.Delete(),
	design: () => designer.SetMode(DesignerMode.Design),
	preview: () => { ShowCanvas(); designer.SetMode(DesignerMode.Preview); },
	simulate: () => { ShowCanvas(); designer.SetMode(DesignerMode.Simulate); },
};

const menu = UseControl(new MenuController({ Items: [
	{ Id: "file", Label: "&File", Items: [{ Id: "new", Label: "&New" }, { Id: "open", Label: "&Open...", Shortcut: "Ctrl+O" }, { Id: "save", Label: "&Save", Shortcut: "Ctrl+S" }] },
	{ Id: "edit", Label: "&Edit", Items: [
		{ Id: "undo", Label: "&Undo", Shortcut: "Ctrl+Z" }, { Id: "redo", Label: "&Redo", Shortcut: "Ctrl+Y" },
		{ Id: "sep", Label: "", Separator: true },
		{ Id: "duplicate", Label: "&Duplicate", Shortcut: "Ctrl+D" }, { Id: "delete", Label: "De&lete", Shortcut: "Del" },
	] },
	{ Id: "view", Label: "&View", Items: [
		{ Id: "design", Label: "&Design" }, { Id: "preview", Label: "&Preview" }, { Id: "simulate", Label: "&Simulate" },
		{ Id: "side-panels", Label: "Side &panels", Checkable: true, Checked: nodesSide.value },
		{ Id: "sep-code", Label: "", Separator: true },
		...CodePlaces.map((place) => ({ Id: `code-${place.Id}`, Label: place.Label, Checkable: true, Checked: place.Id === codePlace.value })),
		{ Id: "sep-layout", Label: "", Separator: true },
		...ShellPresets.map((preset) => ({ Id: `layout-${preset.Id}`, Label: preset.Label, Checkable: true, Checked: preset.Id === shell.value })),
	] },
	{ Id: "theme", Label: "&Theme", Items: ToolThemes.map((preset, index) => ({ Id: `theme-${index}`, Label: preset.Label, Checkable: true, Checked: false })) },
] }));
const extensionIds = new Set<string>();
watch(() => props.menuExtensions, (extensions) => {
	for (let i = menu.Items.length - 1; i >= 0; i--) {
		const top = menu.Items[i]!;
		if (extensionIds.has(top.Id)) menu.Items.splice(i, 1);
		else if (top.Items) top.Items = top.Items.filter((item) => !extensionIds.has(item.Id));
	}
	extensionIds.clear();
	for (const extension of extensions ?? []) {
		const top = menu.Find(extension.Id);
		if (top?.Items) {
			for (const item of extension.Items ?? []) { top.Items.push({ ...item }); extensionIds.add(item.Id); }
		} else {
			menu.Items.splice(menu.Items.findIndex((item) => item.Id === "theme"), 0, { ...extension });
			extensionIds.add(extension.Id);
		}
	}
}, { immediate: true, deep: true });
menu.Events.On("invoke", (item) => {
	if (item.Id === "side-panels") {
		nodesSide.value = item.Checked === true;
		try {
			localStorage.setItem(NodesSideKey, nodesSide.value ? "1" : "0");
		} catch {
			// a browser that keeps nothing: it holds for this run
		}
	} else if (item.Id.startsWith("code-")) PlaceCode(item.Id.slice("code-".length) as CodePlace);
	else if (item.Id.startsWith("layout-")) SetShell(item.Id.slice("layout-".length) as ShellPreset);
	else if (item.Id.startsWith("theme-")) WearTheme(Number(item.Id.slice("theme-".length)));
	else if (Commands[item.Id]) Commands[item.Id]!();
	else emit("menuCommand", item.Id);
});

/** Puts the code editor somewhere else (and remembers it). */
function PlaceCode(place: CodePlace): void {
	codePlace.value = place;
	try {
		localStorage.setItem(CodePlaceKey, place);
	} catch {
		// a browser that keeps nothing: it holds for this run
	}
	if (place !== "tab" && centerView.value === "code") centerView.value = "canvas";
	for (const item of menu.Items.find((top) => top.Id === "view")!.Items!) if (item.Id.startsWith("code-")) item.Checked = item.Id === `code-${place}`;
}

/** Preview and Simulate edit on the canvas, the same surface Design uses. */
function ShowCanvas(): void {
	centerView.value = "canvas";
}

function ApplyCenterView(preset: ShellPreset): void {
	if (preset === "code") centerView.value = props.code ? "code" : "canvas";
	else if (preset === "nodes") centerView.value = "nodes";
	else centerView.value = "canvas";
}

/** Switches the side panels and which view fills the centre, and remembers the choice. */
function SetShell(preset: ShellPreset): void {
	shell.value = preset;
	try {
		localStorage.setItem(ShellKey, preset);
	} catch {
		// a browser that keeps nothing: it holds for this run
	}
	ReplaceDock(BuildShellTree(preset, props.project !== undefined));
	ApplyCenterView(preset);
	for (const item of menu.Items.find((top) => top.Id === "view")!.Items!) if (item.Id.startsWith("layout-")) item.Checked = item.Id === `layout-${preset}`;
}
ApplyCenterView(shell.value);

const toolbar = UseControl(new ToolbarController({ Buttons: [
	{ Id: "design", Label: "Design", Toggle: true, Group: "mode", Pressed: true },
	{ Id: "preview", Label: "Preview", Toggle: true, Group: "mode" },
	{ Id: "simulate", Label: "Simulate", Toggle: true, Group: "mode" },
] }));
toolbar.Events.On("click", (id) => {
	ShowCanvas();
	HaltPlayback();
	Commands[id]!();
});

const playback = ref<"stopped" | "paused" | "playing">("stopped");
let playerRun = 0;

const status = UseControl(new StatusBarController({ Panels: [{ Text: "Ready" }, { Text: "Design", Width: 90 }, { Text: "", Width: 90 }] }));
watchEffect(() => {
	status.SetText(0, message.value);
	status.SetText(1, playback.value === "playing" ? "Play" : playback.value === "paused" ? "Pause" : designer.Mode === DesignerMode.Preview ? "Preview" : designer.Mode === DesignerMode.Simulate ? "Simulate" : "Design");
	status.SetText(2, designer.Dirty ? "Modified" : "");
});

// The designer's look: the one it was left in last time (each change is remembered), or a project's when one opens.
const initial = props.embeddedTheme ?? RememberedTheme("UIDesigner") ?? DefaultToolTheme;
let wearing = false;
const Remember = (): void => { if (!wearing) RememberTheme("UIDesigner", Look()); SyncThemeChecks(); };

const theme = ref(initial.Theme);
const themes = UseControl(new ComboBoxController({ Options: AllThemes.map((t) => ({ Value: t.Id, Label: t.Name })), SelectedIndex: AllThemes.findIndex((t) => t.Id === initial.Theme) }));
themes.Events.On("change", (_index, value) => { theme.value = value; Remember(); });

// The kit the designer (and the layout on its canvas) is drawn with.
const kit = ref(initial.Kit);
const kitValues = AllKits;
const kits = UseControl(new ComboBoxController({ Options: AllKits.map((value) => ({ Value: value, Label: KitLabels[value] })), SelectedIndex: kitValues.indexOf(initial.Kit) }));
kits.Events.On("change", (_index, value) => { kit.value = value; Remember(); });
const tailwind = reactive<TailwindTheme>({ ...DefaultTailwindTheme, ...initial.Tailwind });
function TailwindChoice(values: readonly string[], field: "Accent" | "Neutral"): ComboBoxController<string> {
	const combo = UseControl(new ComboBoxController({ Options: values.map((v) => ({ Value: v, Label: v })), SelectedIndex: values.indexOf(tailwind[field]) }));
	combo.Events.On("change", (_index, value) => { tailwind[field] = value; Remember(); });
	return combo;
}
const accents = TailwindChoice(TailwindAccents, "Accent");
const neutrals = TailwindChoice(TailwindNeutrals, "Neutral");
const dark = UseControl(new CheckBoxController({ Label: "Dark mode", State: tailwind.Dark ? CheckState.Checked : CheckState.Unchecked }));
dark.Events.On("change", () => { tailwind.Dark = dark.Checked; Remember(); });

function Look(): ToolTheme {
	return { Kit: kit.value, Theme: theme.value, Tailwind: { ...tailwind } };
}

/** Puts on a look (a project's), without remembering it as the designer's own. */
function Wear(look: ToolTheme): void {
	wearing = true;
	themes.Choose(AllThemes.findIndex((t) => t.Id === look.Theme));
	kits.Choose(kitValues.indexOf(look.Kit));
	accents.Choose(TailwindAccents.indexOf(look.Tailwind.Accent));
	neutrals.Choose(TailwindNeutrals.indexOf(look.Tailwind.Neutral));
	dark.Checked = look.Tailwind.Dark;
	Object.assign(tailwind, look.Tailwind);
	theme.value = look.Theme;
	kit.value = look.Kit;
	wearing = false;
	SyncThemeChecks();
}

/** The shared theme list, the same one the other tools use. A custom accent simply leaves them all unchecked. */
function SyncThemeChecks(): void {
	const items = menu.Items.find((top) => top.Id === "theme")!.Items!;
	const match = ToolThemes.findIndex((preset) => preset.Kit === kit.value && preset.Theme === theme.value && preset.Tailwind.Accent === tailwind.Accent && preset.Tailwind.Neutral === tailwind.Neutral && preset.Tailwind.Dark === tailwind.Dark);
	for (const item of items) item.Checked = item.Id === `theme-${match}`;
}

function WearTheme(index: number): void {
	if (props.embeddedTheme) {
		emit("embeddedThemeChange", index);
		return;
	}
	const preset = ToolThemes[index]!;
	Wear({ Kit: preset.Kit, Theme: preset.Theme, Tailwind: { ...preset.Tailwind } });
	Remember();
	message.value = preset.Label;
}

// A project opens in the theme its game uses, so its documents look as they will.
watch(() => props.embeddedTheme ?? props.project?.State.Theme, (look) => { if (look) Wear(look); }, { immediate: true });

async function UseThemeInGame(): Promise<void> {
	message.value = await props.project!.SetTheme(Look());
}

//#endregion

//#region preview

/** A fresh view of the layout. Built on each edit: a computed would rebuild twice and the sash would talk to the copy nobody is listening to. */
function OpenDesign(): UiDocument {
	const doc = new UiDocument(JSON.parse(SerializeLayout(designer.Layout)) as UiLayout, { Widgets: widgets });
	doc.Events.On("widget-event", (name, event, args) => {
		if (event !== "weights") return;
		designer.SetProp(name, "Weights", args[0] as number[]);
	});
	return doc;
}
const designDocument = shallowRef(OpenDesign());
const offDesign = designer.Events.On("change", () => { designDocument.value = OpenDesign(); });
const preview = shallowRef<UiDocument | null>(null);
/** Dialogs and message boxes the previewed script opens appear over the canvas. */
const previewDialogs = new DialogService();
const log = ref<string[]>([]);

function PlayerHost(): PlayerHostApi | undefined {
	const host = window.cse?.designer;
	if (!host?.OpenPlayer || !host.ClosePlayer) return undefined;
	return host as PlayerHostApi;
}

function PlayerPayload(): PlayerLaunch {
	const frame = canvasStage.value!.querySelector(".win-designer__fit");
	const fitted = frame?.getBoundingClientRect();
	const rect = fitted && fitted.width > 0 ? fitted : canvasStage.value!.getBoundingClientRect();
	return {
		layout: designer.Export(),
		...(props.componentBundle ? { components: props.componentBundle } : {}),
		theme: Look(),
		run: playerRun,
		viewport: { width: screenSize.value[0], height: screenSize.value[1] },
		bounds: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
	};
}

const playerFrame = ref<HTMLIFrameElement>();

/** The browser designer has no desktop host: the same player page runs in its own frame. */
function SendPlayerFrame(): void {
	playerFrame.value?.contentWindow?.postMessage({ type: "cse-player", payload: PlayerPayload() }, "*");
}

async function SyncPlayer(): Promise<void> {
	if (playback.value !== "playing") return;
	const host = PlayerHost();
	if (!host) {
		SendPlayerFrame();
		return;
	}
	await host.OpenPlayer(PlayerPayload());
}

function HaltPlayback(): void {
	const live = playback.value === "playing";
	playback.value = "stopped";
	if (live) void PlayerHost()?.ClosePlayer();
}

function StartPlayback(): void {
	ShowCanvas();
	playerRun += 1;
	playback.value = "playing";
	void SyncPlayer();
}

function PausePlayback(): void {
	const live = playback.value === "playing";
	playback.value = "paused";
	if (live) void PlayerHost()?.ClosePlayer();
}

const offMode = designer.Events.On("mode-change", (mode) => {
	for (const button of toolbar.Buttons) button.Pressed = button.Id === mode;
	HaltPlayback();
	if (mode !== DesignerMode.Preview) {
		preview.value?.Dispose();
		preview.value = null;
		log.value = [];
		return;
	}
	preview.value?.Dispose();
	const document = new UiDocument(JSON.parse(SerializeLayout(designer.Layout)) as UiLayout, { Scripts: registry, Widgets: widgets, Dialogs: previewDialogs });
	log.value = document.MissingScript ? [`Script "${document.MissingScript}" is not registered: previewing without it`] : [];
	document.Events.On("widget-event", (name, event) => log.value.push(`${name}.${event}`));
	document.Events.On("closed", (result) => log.value.push(`closed: ${result}`));
	preview.value = document;
});
onUnmounted(() => {
	offMode();
	offDesign();
	HaltPlayback();
	preview.value?.Dispose();
	window.removeEventListener("resize", ReadCanvas);
	canvasObserver?.disconnect();
});

//#endregion

//#region palette

/** The palette by groups: the toolkit's widgets first, then Quasar's by Quasar's own groups; the search narrows all of them. */
const paletteFilter = ref("");
const paletteTiles = computed(() => {
	const panel = Locate(dockRoot, "palette");
	return panel?.node.Props["Preview"] === "tiles" || panel?.node.Props["Preview"] === "medium";
});
const paletteGroups = computed(() => {
	const wanted = paletteFilter.value.trim().toLowerCase();
	const groups = new Map<string, string[]>();
	for (const type of widgets.Palette) {
		const definition = widgets.Get(type)!;
		if (wanted && !definition.Label.toLowerCase().includes(wanted) && !type.includes(wanted)) continue;
		const group = GroupOf(definition);
		groups.set(group, [...(groups.get(group) ?? []), type]);
	}
	return [...groups].sort(([a], [b]) => PaletteOrder(a) - PaletteOrder(b)).map(([Name, Types]) => ({ Name, Types, Open: Name === ToolkitGroup || wanted !== "" }));
});

//#endregion

//#region canvas

function OnDragStart(event: DragEvent, type: string): void {
	event.dataTransfer!.setData(WidgetMime, type);
	event.dataTransfer!.effectAllowed = "copy";
}

/**
 * A palette item dropped on the canvas goes where it was released: into the widget under the pointer if that is a
 * container, else next to it. (In design mode only widget wrappers take pointer events, so the drop lands on one.)
 */
function OnDrop(event: DragEvent): void {
	const type = event.dataTransfer!.getData(WidgetMime);
	const widget = (event.target as Element).closest<HTMLElement>("[data-name]");
	if (!type || !widget) return;
	// A widget with slots (Quasar's) takes it into its default slot, where its own layout places it.
	if (widgets.Get(designer.Find(widget.dataset["name"]!)!.Type)!.Slots) {
		designer.Add(type, { Parent: widget.dataset["name"]! });
		return;
	}
	const own = widget.querySelector<HTMLElement>(`[data-container="${widget.dataset["name"]}"]`);
	const container = own ?? widget.parentElement!.closest<HTMLElement>("[data-container]")!;
	const rect = container.getBoundingClientRect();
	designer.Add(type, { Parent: container.dataset["container"]!, X: (event.clientX - rect.left) / fit.value, Y: (event.clientY - rect.top) / fit.value });
}

/** Press: select. Drag: move, or resize from a handle. The whole drag is one undo step. */
function OnCanvasPointerDown(event: PointerEvent): void {
	if (designer.Mode !== DesignerMode.Design || event.button !== 0) return;
	const target = event.target as Element;
	// A sash belongs to the split, not to the widget drag.
	if (target.closest(".win-splitter") !== null) return;
	const element = target.closest<HTMLElement>("[data-name]");
	if (!element) return;
	const name = element.dataset["name"]!;
	event.preventDefault(); // the canvas is edited, not selected as text or dragged as images
	designer.Select(name);
	if (name === designer.Layout.Root.Name) return;

	// The widget as the drag found it; DragTo applies the pointer's movement to it according to its anchors.
	const start = { ...designer.Find(name)! };
	const pointer = { X: event.clientX, Y: event.clientY };
	const handle = (target.closest<HTMLElement>("[data-handle]")?.dataset["handle"] ?? "move") as DragHandle;
	const box = element.getBoundingClientRect();
	element.classList.add("win-designer__lifting");
	lift.value = { x: event.clientX, y: event.clientY, w: box.width, h: box.height };
	designer.BeginGesture();
	track((move) => {
		lift.value = { x: move.clientX, y: move.clientY, w: box.width, h: box.height };
		designer.DragTo(name, start, (move.clientX - pointer.X) / fit.value, (move.clientY - pointer.Y) / fit.value, handle);
	}, () => {
		designer.EndGesture();
		element.classList.remove("win-designer__lifting");
		element.classList.add("win-designer__settling");
		lift.value = null;
	});
}

//#endregion

//#region hierarchy and details

const selected = computed<LayoutNode | null>(() => designer.Selected);
const isRoot = computed(() => selected.value?.Name === designer.Layout.Root.Name);
/** The selected widget is in a slot of a Quasar widget: its parent lays it out, so it has no place or anchors of its own. */
const inSlot = computed(() => {
	// (asked only while a widget is selected)
	const parent = designer.ParentOf(selected.value!.Name);
	return parent !== null && widgets.Get(parent.Type)!.Slots !== undefined;
});
const containers = computed(() => designer.Hierarchy.filter((entry) => entry.Node.Children).map((entry) => entry.Node.Name));

function WithSelected(action: (name: string) => void): void {
	if (designer.SelectedName) action(designer.SelectedName);
}

const InputValue = (event: Event): string => (event.target as HTMLInputElement).value;

/** The document's shortcuts, one "keys = widget" per line. */
const HotkeysText = (): string => Object.entries(designer.Layout.Hotkeys ?? {}).map(([keys, widget]) => `${keys} = ${widget}`).join("\n");
/** The shortcuts as written: lines that aren't one (or name no widget) are reported and left out. */
function OnHotkeys(event: Event): void {
	const wanted = InputValue(event).split("\n").map((line) => line.split("=").map((part) => part.trim())).filter(([keys]) => keys);
	for (const keys of Object.keys(designer.Layout.Hotkeys ?? {})) designer.SetHotkey(keys, null);
	const bad = wanted.filter(([keys, widget]) => designer.SetHotkey(keys!, widget ?? "") === null).map(([keys]) => keys);
	message.value = bad.length ? `Not a shortcut or no such widget: ${bad.join(", ")}` : "Ready";
}

/** The name applies as soon as it is a valid unique identifier; until then the field is marked and the old name kept. */
const nameInvalid = ref(false);
function OnRename(event: Event): void {
	const wanted = InputValue(event);
	nameInvalid.value = !designer.Rename(designer.SelectedName!, wanted);
	if (nameInvalid.value) message.value = `"${wanted}" is not a valid unique name`;
}

function OnNameBlur(event: Event): void {
	designer.EndEdit();
	if (!nameInvalid.value) return;
	nameInvalid.value = false;
	(event.target as HTMLInputElement).value = designer.SelectedName!;
}

function OnReparent(event: Event): void {
	const name = designer.SelectedName!;
	if (designer.Reparent(name, InputValue(event))) return;
	message.value = `${name} can't go there`;
	(event.target as HTMLSelectElement).value = designer.ParentOf(name)!.Name;
}

type GeometryField = "X" | "Y" | "Width" | "Height" | "Right" | "Bottom";
/** What X and Y mean under each anchor mode (horizontal, vertical). */
const OffsetLabels: Record<AnchorMode, [string, string]> = {
	[AnchorMode.Start]: ["Left", "Top"],
	[AnchorMode.End]: ["Right margin", "Bottom margin"],
	[AnchorMode.Center]: ["Offset X", "Offset Y"],
	[AnchorMode.Stretch]: ["Left margin", "Top margin"],
};
/** The geometry fields of the selected widget: for the root its design size; otherwise offsets and sizes per its anchors. */
const geometryFields = computed<{ Field: GeometryField; Label: string; }[]>(() => {
	const node = selected.value!;
	if (isRoot.value) return [{ Field: "Width", Label: "Width" }, { Field: "Height", Label: "Height" }];
	const anchorX = node.AnchorX ?? AnchorMode.Start, anchorY = node.AnchorY ?? AnchorMode.Start;
	return [
		{ Field: "X", Label: OffsetLabels[anchorX][0] },
		{ Field: "Y", Label: OffsetLabels[anchorY][1] },
		anchorX === AnchorMode.Stretch ? { Field: "Right", Label: "Right margin" } : { Field: "Width", Label: "Width" },
		anchorY === AnchorMode.Stretch ? { Field: "Bottom", Label: "Bottom margin" } : { Field: "Height", Label: "Height" },
	];
});

function OnGeometry(field: GeometryField, event: Event): void {
	const value = parseFloat(InputValue(event));
	if (Number.isNaN(value)) return; // still typing ("", "-")
	const node = selected.value!;
	const geometry = { X: node.X, Y: node.Y, Width: node.Width, Height: node.Height, [field]: value };
	if (field === "Right" || field === "Bottom") designer.SetFarMargin(node.Name, field, value);
	else if (field === "X" || field === "Y") designer.MoveTo(node.Name, geometry.X, geometry.Y);
	else designer.ResizeTo(node.Name, geometry.Width, geometry.Height);
}

const lift = ref<{ x: number; y: number; w: number; h: number; } | null>(null);
const canvas = ref<HTMLElement>();
/** The visible canvas viewport (toolbar excluded): fit is derived from this box, not from the scaled frame. */
const canvasStage = ref<HTMLElement>();
/** New anchors keep the widget in place: the parent's size is measured on the canvas. */
function OnAnchor(axis: "AnchorX" | "AnchorY", event: Event): void {
	const node = selected.value!;
	const anchors = { AnchorX: node.AnchorX ?? AnchorMode.Start, AnchorY: node.AnchorY ?? AnchorMode.Start, [axis]: InputValue(event) as AnchorMode };
	const parent = canvas.value!.querySelector<HTMLElement>(`[data-container="${designer.ParentOf(node.Name)!.Name}"]`)!;
	designer.SetAnchors(node.Name, anchors.AnchorX, anchors.AnchorY, parent.clientWidth, parent.clientHeight);
}

/** The screen the layout is shown on, in design and in preview: its own design size or a common resolution. */
const ScreenSizes = ["640x480", "800x600", "1024x768", "1280x720", "1366x768", "1600x900", "1920x1080", "2560x1440", "390x844", "768x1024"];
const screen = ref("layout");
const screenSize = computed(() => (screen.value === "layout" ? [designer.Layout.Root.Width, designer.Layout.Root.Height] : screen.value.split("x").map(Number)) as [number, number]);
const canvasBox = ref({ w: 0, h: 0 });
/** How far the chosen resolution must shrink to sit inside the canvas. Unmeasured canvases stay at 1. */
const fit = computed(() => {
	const [w, h] = screenSize.value;
	if (canvasBox.value.w < 32 || canvasBox.value.h < 32) return 1;
	return Math.min(1, canvasBox.value.w / w, canvasBox.value.h / h);
});
function ReadCanvas(): void {
	const stage = canvasStage.value;
	if (!stage) return;
	canvasBox.value = { w: stage.clientWidth, h: stage.clientHeight };
	if (playback.value === "playing") void nextTick(SyncPlayer);
}
let canvasObserver: ResizeObserver | undefined;
function ObserveStage(): void {
	const stage = canvasStage.value;
	if (!canvasObserver || !stage) return;
	canvasObserver.observe(stage);
}
onMounted(() => {
	if (typeof ResizeObserver !== "undefined") canvasObserver = new ResizeObserver(ReadCanvas);
	ObserveStage();
	ReadCanvas();
	window.addEventListener("resize", ReadCanvas);
});
watch(canvasStage, () => { ObserveStage(); ReadCanvas(); });
watch(centerView, () => { void nextTick(ReadCanvas); });

function OnProp(kind: PropKind, key: string, event: Event): void {
	const element = event.target as HTMLInputElement;
	const name = designer.SelectedName!;
	if (kind === PropKind.Boolean) designer.SetProp(name, key, element.checked);
	else if (kind === PropKind.Lines) designer.SetProp(name, key, element.value.split("\n").filter((line) => line !== ""));
	else if (kind === PropKind.Text || kind === PropKind.Choice) designer.SetProp(name, key, element.value);
	else designer.SetProp(name, key, parseFloat(element.value)); // a partial number ("", "-") is not a number: ignored
}

//#region items of combo boxes and radio buttons: how many, and what each is called

const MaxItems = 64;
const ItemsOf = (key: string): string[] => selected.value!.Props[key] as string[];

/** Keeps the widget's chosen option valid after its items changed (the index of a combo box, the name for radio buttons). */
function FixSelection(items: string[]): void {
	const node = selected.value!;
	const chosen = widgets.Get(node.Type)!.Props.find((prop) => prop.Key === "Selected");
	if (!chosen) return;
	const current = node.Props["Selected"];
	if (chosen.Kind === PropKind.Number) designer.SetProp(node.Name, "Selected", FMath.Min(FMath.Max(Number(current), 0), items.length - 1));
	else if (!items.includes(current as string)) designer.SetProp(node.Name, "Selected", items[0]!);
}

function OnItemCount(prop: PropDefinition, event: Event): void {
	const wanted = FMath.Round(parseFloat(InputValue(event)));
	if (Number.isNaN(wanted)) return; // still typing
	const count = FMath.Min(FMath.Max(wanted, 1), MaxItems);
	const items = ItemsOf(prop.Key).slice(0, count);
	// New items continue the numbering of the widget's default names ("Option 3"), skipping names already taken.
	const prefix = String((prop.Default as string[])[0] ?? "Item 1").replace(/\d+$/, "");
	for (let n = items.length + 1; items.length < count; n++) {
		if (!items.includes(`${prefix}${n}`)) items.push(`${prefix}${n}`);
	}
	designer.SetProp(selected.value!.Name, prop.Key, items); // a list of names is always a valid Items value
	FixSelection(items);
}

/** Names are kept non-empty and unique (radio buttons are told apart by name); a bad name is not applied and the field is restored on leaving it. */
function OnItemName(prop: PropDefinition, index: number, event: Event): void {
	const name = InputValue(event);
	const items = [...ItemsOf(prop.Key)];
	const previous = items[index]!;
	if (name === "" || items.some((item, i) => i !== index && item === name)) return;
	items[index] = name;
	const node = selected.value!;
	if (designer.SetProp(node.Name, prop.Key, items) && node.Props["Selected"] === previous) designer.SetProp(node.Name, "Selected", name);
}

function OnItemBlur(prop: PropDefinition, index: number, event: Event): void {
	designer.EndEdit();
	(event.target as HTMLInputElement).value = ItemsOf(prop.Key)[index]!;
}

//#endregion

/** Enter in a details field commits it (the field's change event), as in property inspectors. */
function Commit(event: KeyboardEvent): void {
	(event.target as HTMLInputElement).blur();
}

//#region skin panel

const detailsTab = ref<"properties" | "skin">("properties");
const skinPart = ref(SkinPart.Button);
const skinState = ref(SkinState.Normal);
const skinStates = computed(() => Object.keys(PartInfo[skinPart.value].States) as SkinState[]);
const skinStyle = computed<PartStyle>(() => designer.Layout.Skin?.Parts[skinPart.value]?.[skinState.value] ?? {});
const sprite = computed(() => skinStyle.value.Sprite);
/** The layout's skin when it isn't one of the presets (edited, or loaded from a file): listed in the preset box too. */
const customSkin = computed(() => {
	const skin = designer.Layout.Skin;
	return skin && !SkinPresets.some((preset) => preset.Id === skin.Id) ? skin : null;
});

function OnPreset(event: Event): void {
	const id = InputValue(event);
	const preset = SkinPresets.find((p) => p.Id === id);
	if (preset) designer.SetSkin(preset);
	else if (id === "") designer.SetSkin(null);
}

function OnSkinPart(event: Event): void {
	skinPart.value = InputValue(event) as SkinPart;
	if (!skinStates.value.includes(skinState.value)) skinState.value = SkinState.Normal;
}

function SetStyle<K extends keyof PartStyle>(field: K, value: PartStyle[K] | undefined): void {
	designer.SetSkinStyle(skinPart.value, skinState.value, field, value);
}

function NumberOf(event: Event): number | undefined {
	const value = parseFloat(InputValue(event));
	return Number.isNaN(value) ? undefined : value;
}

/** Empty text removes the setting, so the theme shows through again. */
function OnSkinText(field: "Background" | "TextColor" | "Font" | "Shadow", event: Event): void {
	const value = InputValue(event).trim();
	SetStyle(field, value === "" ? undefined : value);
}

function OnSkinNumber(field: "FontSize" | "Radius" | "MinHeight", event: Event): void {
	SetStyle(field, NumberOf(event));
}

function OnPadding(event: Event): void {
	const value = NumberOf(event);
	SetStyle("Padding", value === undefined ? undefined : [value, value, value, value]);
}

function OnSlice(index: number, event: Event): void {
	const value = NumberOf(event);
	if (value === undefined) return;
	const slice = [...sprite.value!.Slice] as Box4;
	slice[index] = value;
	SetStyle("Sprite", { ...sprite.value!, Slice: slice });
}

function OnBorder(event: Event): void {
	const value = NumberOf(event);
	const next: SkinSprite = { ...sprite.value! };
	if (value === undefined) delete next.Border;
	else next.Border = [value, value, value, value];
	SetStyle("Sprite", next);
}

function ReadDataUrl(file: File): Task<string> {
	const read = new TaskCompletionSource<string>();
	const reader = new FileReader();
	reader.onload = () => read.TrySetResult(reader.result as string);
	reader.readAsDataURL(file);
	return read.Task;
}

/** An uploaded image becomes the sprite of the chosen part and state; a new image keeps the slicing set up before. */
async function OnSpriteFile(event: Event): Promise<void> {
	const input = event.target as HTMLInputElement;
	const file = input.files![0];
	if (!file) return;
	const base: SkinSprite = sprite.value ?? { Image: "", Slice: [8, 8, 8, 8] };
	SetStyle("Sprite", { ...base, Image: await ReadDataUrl(file) });
	input.value = "";
}

function SaveSkin(): void {
	const skin = designer.Layout.Skin;
	if (skin) Download(`${skin.Name}.skin.json`, JSON.stringify(skin, null, 2));
}

async function OnOpenSkin(event: Event): Promise<void> {
	const input = event.target as HTMLInputElement;
	const file = input.files![0];
	if (!file) return;
	try {
		designer.SetSkin(ParseSkin(await file.text()));
		message.value = `Opened ${file.name}`;
	} catch (error) {
		message.value = (error as Error).message;
	}
	input.value = "";
}

//#endregion

function OnKeyDown(event: KeyboardEvent): void {
	// Ctrl+S saves (also while typing in a field), instead of the browser's "save the page".
	// In the code editor (its tab, or beside the design) the keys are the code's: Ctrl+S saves the open file.
	const inCode = props.code !== undefined && (centerView.value === "code" || (event.target as Element | null)?.closest?.(".win-code") !== null);
	if (event.code === "KeyS" && (event.ctrlKey || event.metaKey)) {
		event.preventDefault();
		if (inCode) void props.code!.Save().then((result) => { message.value = result; });
		else Save();
		return;
	}
	if (event.code === "KeyO" && (event.ctrlKey || event.metaKey)) {
		event.preventDefault();
		openInput.value!.click();
		return;
	}
	if (inCode) return;
	if ((event.target as Element).matches("input, textarea, select")) return;
	designer.KeyDown(event.code, { Ctrl: event.ctrlKey || event.metaKey, Shift: event.shiftKey });
}

async function OnOpen(event: Event): Promise<void> {
	const input = event.target as HTMLInputElement;
	const file = input.files![0];
	if (!file) return;
	message.value = designer.Import(await file.text()) ?? `Opened ${file.name}`;
	input.value = "";
}

const Checked = (event: Event): boolean => (event.target as HTMLInputElement).checked;
</script>

<template>
	<WinThemeProvider :theme="theme" :kit="kit" :tailwind="tailwind" class="win-designer-root">
	<component :is="menuTarget ? 'div' : WinNativeFrame" :class="{ 'win-designer-embedded': menuTarget }" title="UI Designer">
		<div class="win-designer" tabindex="0" @keydown="OnKeyDown">
			<input ref="openInput" class="win-designer__open" type="file" accept=".json,application/json" hidden @change="OnOpen">
			<div v-if="lift" class="win-designer__ghost" :style="{ left: `${lift.x}px`, top: `${lift.y}px`, width: `${lift.w}px`, height: `${lift.h}px` }" />
			<div class="win-designer__chrome">
				<Teleport v-if="menuTarget" :to="menuTarget">
					<WinMenuBar :controller="menu" class="win-designer__menu editor-designer-menu" />
				</Teleport>
				<WinMenuBar v-else :controller="menu" class="win-designer__menu" />
			<div v-if="!embeddedTheme" class="win-designer__bar">

				<div v-if="!embeddedTheme" class="win-designer__look">
					<label class="win-designer__kit"><span class="win-designer__bar-label">Kit</span><WinComboBox :controller="kits" /></label>
					<label v-if="kit === WinKit.Classic" class="win-designer__theme"><span class="win-designer__bar-label">Theme</span><WinComboBox :controller="themes" /></label>
					<div v-else class="win-designer__tailwind">
						<label><span class="win-designer__bar-label">Accent</span><WinComboBox :controller="accents" /></label>
						<label><span class="win-designer__bar-label">Neutral</span><WinComboBox :controller="neutrals" /></label>
						<WinSwitch :controller="dark" />
					</div>
				</div>

			</div>
			</div>

			<div class="win-designer__body">
				<WinDock edges class="win-designer__dock" :class="{ 'win-dock--hide-side': centerView === 'nodes' && !nodesSide }" :node="displayRoot" @move="OnDockMove" @close="OnDockClose" @edge="OnEdge" @open-edge="OnOpenEdge">
				<template v-if="project" #project>
					<WinProjectPanel :session="project" :designer="designer" :browse-only="browseProjectOnly === true" @message="(text: string) => message = text" @use-theme="UseThemeInGame" />
				</template>
				<template #palette>
					<fieldset class="win-groupbox win-designer__palette win-designer__stretch">
						<input v-model="paletteFilter" class="win-textbox win-designer__palette-filter" data-field="PaletteFilter" placeholder="Find a widget…">
						<div class="win-designer__palette-groups">
						<details v-for="group in paletteGroups" :key="group.Name" class="win-designer__palette-group" :open="group.Open" :data-group="group.Name">
						<summary>{{ group.Name }}</summary>
						<div class="win-designer__palette-list">
						<button
							v-for="type in group.Types"
							:key="type"
							type="button"
							class="win-button win-designer__palette-item"
							draggable="true"
							:data-type="type"
							@click="designer.Add(type)"
							@dragstart="OnDragStart($event, type)"
						><PalettePreview v-if="paletteTiles" :type="type" :widgets="widgets" /><span>{{ widgets.Get(type)!.Label }}</span></button>
						</div>
						</details>
						</div>
					</fieldset>
				</template>
				<template #hierarchy>
					<fieldset class="win-groupbox win-designer__hierarchy win-designer__stretch">
						<div class="win-designer__hierarchy-tools">
							<button type="button" class="win-button" aria-label="Move up" @click="WithSelected(designer.SendBackward.bind(designer))">▲</button>
							<button type="button" class="win-button" aria-label="Move down" @click="WithSelected(designer.BringForward.bind(designer))">▼</button>
							<button type="button" class="win-button" aria-label="Duplicate" @click="WithSelected(designer.Duplicate.bind(designer))">⧉</button>
							<button type="button" class="win-button" aria-label="Delete" @click="WithSelected(designer.Delete.bind(designer))">✕</button>
						</div>
						<ul class="win-tree win-designer__tree">
							<li
								v-for="entry in designer.Hierarchy"
								:key="entry.Node.Name"
								class="win-designer__tree-item"
								:class="{ 'win-designer__tree-item--selected': entry.Node.Name === designer.SelectedName }"
								:style="{ paddingLeft: `${4 + entry.Depth * 14}px` }"
								:draggable="centerView === 'nodes'"
								@dragstart="$event.dataTransfer?.setData('application/x-cse-ui-widget', entry.Node.Name)"
								@click="designer.Select(entry.Node.Name)"
							>{{ entry.Node.Name }}</li>
						</ul>
					</fieldset>
				</template>
				<template #center>
				<div class="win-designer__center win-designer__stretch">
				<div class="win-designer__tabs win-designer__views">
					<button type="button" class="win-button win-designer__view-button" :aria-pressed="centerView === 'canvas'" data-view="canvas" @click="centerView = 'canvas'">Canvas</button>
					<button type="button" class="win-button win-designer__view-button" :aria-pressed="centerView === 'nodes'" data-view="nodes" @click="centerView = 'nodes'">Nodes</button>
					<button v-if="centerView === 'nodes'" type="button" class="win-button win-designer__view-button" :aria-pressed="showGeneratedCode" @click="showGeneratedCode = !showGeneratedCode">Generated code</button>
					<button v-if="code && !codeBeside" type="button" class="win-button win-designer__view-button" :aria-pressed="centerView === 'code'" data-view="code" @click="centerView = 'code'">Code</button>
					<WinToolbar :controller="toolbar" class="win-designer__toolbar" aria-label="Editor mode" :data-mode="designer.Mode" :style="{ '--mode-index': ['design', 'preview', 'simulate'].indexOf(designer.Mode) }" />
				</div>
				<div class="win-designer__work" :class="`win-designer__work--code-${codeBeside ? codePlace : 'tab'}`">
				<div class="win-designer__design">
				<div v-if="code && centerView === 'code'" class="win-designer__code-view">
					<WinCodeEditor :session="code" :dark="dark.Checked" :font-size="16" @message="(text: string) => message = text" />
				</div>
				<div v-if="centerView === 'nodes'" class="win-designer__nodes win-designer__stretch">
					<WinNodeEditor :designer="designer" :widgets="widgets" />
					<pre v-if="showGeneratedCode" class="win-designer__code">{{ generatedCode }}</pre>
				</div>
				<section v-show="centerView === 'canvas'" ref="canvas" class="win-designer__canvas win-designer__stretch" @dragover.prevent @drop.prevent="OnDrop" @pointerdown="OnCanvasPointerDown">
					<header class="win-designer__canvas-toolbar">
						<div v-if="designer.Mode === DesignerMode.Simulate" class="win-designer__transport">
							<button type="button" class="win-button" data-transport="stop" :class="{ 'win-designer__transport--on': playback === 'stopped' }" @click="HaltPlayback">Stop</button>
							<button type="button" class="win-button" data-transport="pause" :class="{ 'win-designer__transport--on': playback === 'paused' }" @click="PausePlayback">Pause</button>
							<button type="button" class="win-button" data-transport="play" :class="{ 'win-designer__transport--on': playback === 'playing' }" @click="StartPlayback">Play</button>
						</div>
						<label class="win-designer__screen">
							<span class="win-designer__screen-label">Screen</span>
							<select class="win-textbox" data-field="Screen" :value="screen" @change="screen = InputValue($event); ReadCanvas()">
								<option value="layout">Layout size ({{ designer.Layout.Root.Width }} × {{ designer.Layout.Root.Height }})</option>
								<option v-for="size in ScreenSizes" :key="size" :value="size">{{ size.replace("x", " × ") }}</option>
							</select>
						</label>
					</header>
					<div ref="canvasStage" class="win-designer__stage">
						<iframe v-if="playback === 'playing' && !PlayerHost()" ref="playerFrame" class="win-designer__player" :style="{ width: `${Math.max(1, screenSize[0] * fit)}px`, height: `${Math.max(1, screenSize[1] * fit)}px` }" src="./player.html" title="Play" @load="SendPlayerFrame"></iframe>
						<div class="win-designer__fit" :style="{ width: `${screenSize[0] * fit}px`, height: `${screenSize[1] * fit}px` }">
							<div class="win-designer__frame" data-resolution :data-scale="fit" :style="{ width: `${screenSize[0]}px`, height: `${screenSize[1]}px`, transform: `scale(${fit})` }">
								<span class="win-designer__screen-tag">{{ screenSize[0] }} × {{ screenSize[1] }}</span>
								<WinLayoutView v-if="preview" :document="preview" :width="screenSize[0]" :height="screenSize[1]" />
								<WinLayoutView v-else :document="designDocument" design :selected="designer.SelectedName" :width="screenSize[0]" :height="screenSize[1]" />
								<WinDialogHost v-if="preview" :service="previewDialogs" />
								<ul v-if="preview" class="win-designer__log">
									<li v-for="(line, index) in log" :key="index">{{ line }}</li>
								</ul>
							</div>
						</div>
					</div>
				</section>
				</div>
				<template v-if="codeBeside">
					<WinSplitter :controller="codeSplitter" :horizontal="codeAcross" />
					<div class="win-designer__code-docked" :style="codeAcross ? { height: `${codeSplitter.Size}px` } : { width: `${codeSplitter.Size}px` }">
						<WinCodeEditor :session="code!" :dark="dark.Checked" :font-size="16" @message="(text: string) => message = text" />
					</div>
				</template>
				</div>
				</div>
				</template>
				<template #properties>
				<div class="win-designer__details win-designer__stretch">
					<div class="win-designer__tabs">
						<button type="button" class="win-button win-designer__view-button" :aria-pressed="detailsTab === 'properties'" data-tab="properties" @click="detailsTab = 'properties'">Properties</button>
						<button type="button" class="win-button win-designer__view-button" :aria-pressed="detailsTab === 'skin'" data-tab="skin" @click="detailsTab = 'skin'">Skin</button>
					</div>
					<template v-if="detailsTab === 'properties'">
					<fieldset class="win-groupbox">
						<legend class="win-groupbox__title">Layout</legend>
						<label>Name <input class="win-textbox" data-field="LayoutName" :value="designer.Layout.Name" @keydown.enter="Commit" @focus="designer.BeginEdit()" @blur="designer.EndEdit()" @input="designer.SetLayoutName(InputValue($event))"></label>
						<label>Script
							<select class="win-textbox" data-field="Script" :value="designer.Layout.Script" @change="designer.SetScript(InputValue($event))">
								<option value="">(none)</option>
								<option v-for="name in registry.Names" :key="name" :value="name">{{ name }}</option>
							</select>
						</label>
						<label title="On: clicks on empty places go through to the game (a HUD). Off: the document covers the game (a pause menu).">Click pass-through
							<input type="checkbox" data-field="LayoutClickThrough" :checked="IsClickThrough(designer.Layout)" @change="designer.SetDocumentClickThrough(Checked($event))">
						</label>
						<label title="Keyboard shortcuts while the document is shown, one per line: Ctrl+S = SaveButton presses the widget SaveButton.">Hotkeys
							<textarea class="win-textbox" data-field="Hotkeys" :value="HotkeysText()" @change="OnHotkeys"></textarea>
						</label>
					</fieldset>

					<fieldset v-if="selected" class="win-groupbox">
						<legend class="win-groupbox__title">{{ widgets.Get(selected.Type)!.Label }}</legend>
						<label>Name <input class="win-textbox" :class="{ 'win-designer__field--invalid': nameInvalid }" data-field="Name" :value="selected.Name" @keydown.enter="Commit" @focus="designer.BeginEdit()" @blur="OnNameBlur" @input="OnRename"></label>
						<template v-if="!isRoot && !inSlot">
							<label>Parent
								<select class="win-textbox" data-field="Parent" :value="designer.ParentOf(selected.Name)!.Name" @change="OnReparent">
									<option v-for="name in containers" :key="name" :value="name">{{ name }}</option>
								</select>
							</label>
							<label>Anchor X
								<select class="win-textbox" data-field="AnchorX" :value="selected.AnchorX ?? 'start'" @change="OnAnchor('AnchorX', $event)">
									<option value="start">Left</option><option value="end">Right</option><option value="center">Center</option><option value="stretch">Stretch</option>
								</select>
							</label>
							<label>Anchor Y
								<select class="win-textbox" data-field="AnchorY" :value="selected.AnchorY ?? 'start'" @change="OnAnchor('AnchorY', $event)">
									<option value="start">Top</option><option value="end">Bottom</option><option value="center">Center</option><option value="stretch">Stretch</option>
								</select>
							</label>
						</template>
						<label title="On: clicks go through this widget to what is under it (a crosshair over the game).">Click pass-through
							<input type="checkbox" data-field="ClickThrough" :checked="selected.ClickThrough === true" @change="designer.SetClickThrough(selected.Name, Checked($event))">
						</label>
						<label title="On: pop-ups of this widget (a combo box list) stay inside the window and are clipped by it. Off: they float above everything and can leave the window, as in Windows Forms.">Embed in window bounds
							<input type="checkbox" data-field="EmbedInWindow" :checked="selected.EmbedInWindow !== false" @change="designer.SetEmbedInWindow(selected.Name, Checked($event))">
						</label>
						<label v-if="inSlot">Parent
							<select class="win-textbox" data-field="Parent" :value="designer.ParentOf(selected.Name)!.Name" @change="OnReparent">
								<option v-for="name in containers" :key="name" :value="name">{{ name }}</option>
							</select>
						</label>
						<div v-if="!inSlot" class="win-designer__geometry">
							<template v-for="geometry in geometryFields" :key="geometry.Field">
								<span>{{ geometry.Label }}</span>
								<input class="win-textbox" type="number" :data-field="geometry.Field" :value="selected[geometry.Field]" @keydown.enter="Commit" @focus="designer.BeginEdit()" @blur="designer.EndEdit()" @input="OnGeometry(geometry.Field, $event)">
							</template>
						</div>
						<WinQuasarInspector v-if="widgets.Get(selected.Type)!.OpenProps" :designer="designer" :node="selected" :widgets="widgets" />
						<template v-for="prop in widgets.Get(selected.Type)!.Props" v-else :key="prop.Key">
						<div v-if="prop.Kind === PropKind.Items" class="win-designer__items" :data-prop="prop.Key">
							<label>{{ prop.Label }}
								<input class="win-textbox" type="number" min="1" :max="MaxItems" :data-items-count="prop.Key" :value="ItemsOf(prop.Key).length" @keydown.enter="Commit" @focus="designer.BeginEdit()" @blur="designer.EndEdit()" @input="OnItemCount(prop, $event)">
							</label>
							<label v-for="(item, index) in ItemsOf(prop.Key)" :key="index" class="win-designer__item">{{ index + 1 }}.
								<input class="win-textbox" :data-item="`${prop.Key}${index}`" :value="item" @keydown.enter="Commit" @focus="designer.BeginEdit()" @blur="OnItemBlur(prop, index, $event)" @input="OnItemName(prop, index, $event)">
							</label>
						</div>
						<label v-else :class="`win-designer__prop--${prop.Kind}`">{{ prop.Label }}
							<input v-if="prop.Kind === PropKind.Boolean" type="checkbox" :data-prop="prop.Key" :checked="Boolean(selected.Props[prop.Key])" @change="OnProp(prop.Kind, prop.Key, $event)">
							<select v-else-if="prop.Kind === PropKind.Choice" class="win-textbox" :data-prop="prop.Key" :value="selected.Props[prop.Key]" @change="OnProp(prop.Kind, prop.Key, $event)">
								<option v-for="choice in prop.Choices" :key="choice" :value="choice">{{ choice }}</option>
							</select>
							<textarea v-else-if="prop.Kind === PropKind.Lines" class="win-textbox" :data-prop="prop.Key" :value="(selected.Props[prop.Key] as string[]).join('\n')" @focus="designer.BeginEdit()" @blur="designer.EndEdit()" @input="OnProp(prop.Kind, prop.Key, $event)" />
							<input v-else class="win-textbox" :type="prop.Kind === PropKind.Number ? 'number' : 'text'" :data-prop="prop.Key" :value="selected.Props[prop.Key]" @keydown.enter="Commit" @focus="designer.BeginEdit()" @blur="designer.EndEdit()" @input="OnProp(prop.Kind, prop.Key, $event)">
						</label>
						</template>
					</fieldset>
					<p v-else class="win-designer__hint">Select a widget on the canvas or in the hierarchy.</p>
					</template>

					<template v-else>
						<fieldset class="win-groupbox">
							<legend class="win-groupbox__title">Skin</legend>
							<label>Skin
								<select class="win-textbox" data-skin="Preset" :value="designer.Layout.Skin?.Id ?? ''" @change="OnPreset">
									<option value="">(theme only)</option>
									<option v-for="preset in SkinPresets" :key="preset.Id" :value="preset.Id">{{ preset.Name }}</option>
									<option v-if="customSkin" :value="customSkin.Id">{{ customSkin.Name }}</option>
								</select>
							</label>
							<div class="win-designer__row">
								<button type="button" class="win-button" data-skin="SaveSkin" @click="SaveSkin">Save skin</button>
								<label class="win-button win-designer__file">Open skin...<input type="file" accept=".json,application/json" data-skin="OpenSkin" hidden @change="OnOpenSkin"></label>
							</div>
						</fieldset>
						<fieldset class="win-groupbox">
							<legend class="win-groupbox__title">Part and state</legend>
							<label>Part
								<select class="win-textbox" data-skin="Part" :value="skinPart" @change="OnSkinPart">
									<option v-for="part in SkinParts" :key="part" :value="part">{{ PartInfo[part].Label }}</option>
								</select>
							</label>
							<label>State
								<select class="win-textbox" data-skin="State" :value="skinState" @change="skinState = InputValue($event) as SkinState">
									<option v-for="state in skinStates" :key="state" :value="state">{{ state }}</option>
								</select>
							</label>
						</fieldset>
						<fieldset class="win-groupbox">
							<legend class="win-groupbox__title">Sprite (9-slice)</legend>
							<div class="win-designer__row">
								<label class="win-button win-designer__file">Image...<input type="file" accept="image/*" data-skin="SpriteFile" hidden @change="OnSpriteFile"></label>
								<button type="button" class="win-button" data-skin="RemoveSprite" @click="SetStyle('Sprite', undefined)">Remove</button>
							</div>
							<template v-if="sprite">
								<img class="win-designer__sprite-preview" :src="sprite.Image" alt="">
								<label>Slice (T R B L)
									<span class="win-designer__row">
										<input v-for="(value, index) in sprite.Slice" :key="index" class="win-textbox" type="number" :data-skin="`Slice${index}`" :value="value" @keydown.enter="Commit" @focus="designer.BeginEdit()" @blur="designer.EndEdit()" @input="OnSlice(index, $event)">
									</span>
								</label>
								<label>Border (px) <input class="win-textbox" type="number" data-skin="Border" :value="sprite.Border?.[0] ?? ''" placeholder="= slice" @keydown.enter="Commit" @focus="designer.BeginEdit()" @blur="designer.EndEdit()" @input="OnBorder"></label>
								<label>Repeat
									<select class="win-textbox" data-skin="Repeat" :value="sprite.Repeat ?? 'stretch'" @change="SetStyle('Sprite', { ...sprite, Repeat: InputValue($event) as 'stretch' })">
										<option value="stretch">stretch</option><option value="round">round</option><option value="repeat">repeat</option>
									</select>
								</label>
								<label class="win-designer__prop--boolean">Fill centre <input type="checkbox" data-skin="Fill" :checked="sprite.Fill !== false" @change="SetStyle('Sprite', { ...sprite, Fill: ($event.target as HTMLInputElement).checked })"></label>
							</template>
						</fieldset>
						<fieldset class="win-groupbox">
							<legend class="win-groupbox__title">Look</legend>
							<label v-for="field in (['Background', 'TextColor', 'Font', 'Shadow'] as const)" :key="field">{{ field }}
								<input class="win-textbox" :data-skin="field" :value="skinStyle[field] ?? ''" @keydown.enter="Commit" @focus="designer.BeginEdit()" @blur="designer.EndEdit()" @input="OnSkinText(field, $event)">
							</label>
							<label v-for="field in (['FontSize', 'Radius', 'MinHeight'] as const)" :key="field">{{ field }}
								<input class="win-textbox" type="number" :data-skin="field" :value="skinStyle[field] ?? ''" @keydown.enter="Commit" @focus="designer.BeginEdit()" @blur="designer.EndEdit()" @input="OnSkinNumber(field, $event)">
							</label>
							<label>Padding <input class="win-textbox" type="number" data-skin="Padding" :value="skinStyle.Padding?.[0] ?? ''" @keydown.enter="Commit" @focus="designer.BeginEdit()" @blur="designer.EndEdit()" @input="OnPadding"></label>
							<button type="button" class="win-button" data-skin="Clear" @click="designer.ClearSkinState(skinPart, skinState)">Clear this state</button>
						</fieldset>
					</template>
				</div>
				</template>
				</WinDock>
			</div>

			<WinStatusBar :controller="status" class="win-designer__statusbar" />
		</div>
	</component>
	</WinThemeProvider>
</template>

<style scoped>
/*
 * The designer's own chrome: kit-neutral colours. Each one is the Tailwind kit's token, falling back to the classic
 * theme's variable, so the whole editor (not just its buttons) follows the kit, its palettes and dark mode.
 */
.win-designer-root {
	--d-surface: var(--kit-surface, var(--face));
	--d-panel: var(--kit-panel, var(--face));
	--d-field: var(--kit-field, var(--window));
	--d-ink: var(--kit-ink, var(--text));
	--d-muted: var(--kit-muted, var(--shadow));
	--d-line: var(--kit-line, var(--shadow));
	--d-selected: var(--kit-selected, var(--select));
	--d-selected-ink: var(--kit-selected-ink, var(--select-text));
	height: 100%;
}
.win-designer { display: flex; flex-direction: column; height: 100%; background: var(--d-panel); color: var(--d-ink); outline: none; user-select: none; }
.win-designer input, .win-designer textarea { user-select: text; }
.win-designer__chrome { position: relative; z-index: 50; display: flex; flex-direction: column; border-bottom: 1px solid var(--d-line); background: var(--d-panel); }
.win-designer__menu { height: 28px; }
.win-designer-embedded { height: 100%; min-height: 0; }
.win-designer__bar { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; padding: 4px 8px; background: var(--d-panel); }
.win-designer__toolbar { flex: 0 0 auto; flex-wrap: nowrap; margin-inline-start: auto; }
.win-designer__toolbar :deep(.win-toolbar__button) { min-height: 20px; padding: 0 8px; font-size: 12px; }
.win-designer-root:not(.win-kit--classic) .win-designer__toolbar { position: relative; isolation: isolate; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0; min-height: 0; padding: 0; border: 0; background: transparent; }
.win-designer__toolbar[data-mode="design"] { --mode-color: #6cb8fb; }
.win-designer__toolbar[data-mode="preview"] { --mode-color: #f6b18a; }
.win-designer__toolbar[data-mode="simulate"] { --mode-color: #baa1f5; }
.win-designer-root:not(.win-kit--classic) .win-designer__toolbar::before { content: ""; position: absolute; z-index: 0; inset: 0 auto 0 0; width: calc(100% / 3); border-radius: 8px; background: var(--mode-color); transform: translateX(calc(var(--mode-index) * 100%)); transition: transform 180ms ease, background-color 180ms ease; pointer-events: none; }
.win-designer-root:not(.win-kit--classic) .win-designer__toolbar :deep(.win-toolbar__button) { position: relative; z-index: 1; min-width: 0; height: 20px; border: 0; border-radius: 8px; background: transparent; color: inherit; transition: color 180ms ease; }
.win-designer-root:not(.win-kit--classic) .win-designer__toolbar :deep(.win-toolbar__button:not(.win-toolbar__button--pressed):hover) { background: color-mix(in srgb, currentColor 8%, transparent); }
.win-designer-root:not(.win-kit--classic) .win-designer__toolbar :deep(.win-toolbar__button--pressed), .win-designer-root:not(.win-kit--classic) .win-designer__toolbar :deep(.win-toolbar__button--pressed:hover) { background: transparent; color: #172033; }
.win-designer__toolbar :deep(.win-toolbar__button:focus-visible) { outline: 2px solid currentColor; outline-offset: -4px; }
.win-designer-root.win-kit--classic .win-designer__toolbar { gap: 4px; padding: 0; min-height: 20px; background: transparent; }
.win-designer-root.win-family--aero { --d-muted: #595959; }
.win-designer-root.win-kit--classic:not(.win-family--aero) .win-designer__toolbar :deep(.win-toolbar__button) { border-radius: 0; background: transparent; box-shadow: none; transition: none; }
.win-designer-root.win-kit--classic:not(.win-family--aero) .win-designer__toolbar :deep(.win-toolbar__button:hover:not(:disabled)) { border-color: var(--shadow); background: color-mix(in srgb, var(--face) 92%, var(--text)); }
.win-designer-root.win-kit--classic:not(.win-family--aero) .win-designer__toolbar :deep(.win-toolbar__button--pressed) { border-color: var(--shadow) !important; background: color-mix(in srgb, var(--face) 88%, var(--text)); }
@media (prefers-reduced-motion: reduce) {
	.win-designer-root:not(.win-kit--classic) .win-designer__toolbar::before,
	.win-designer-root:not(.win-kit--classic) .win-designer__toolbar :deep(.win-toolbar__button) { transition: none; }
}
.win-designer__look { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; min-width: 0; }
.win-designer__kit, .win-designer__theme, .win-designer__tailwind label { display: inline-flex; align-items: center; gap: 8px; }
.win-designer__tailwind { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.win-designer__bar-label { font-size: 0.85em; color: var(--d-muted); white-space: nowrap; }
.win-designer__body { position: relative; display: flex; flex: 1; min-height: 0; background: var(--d-surface); }
.win-designer__dock { flex: 1 1 auto; align-self: stretch; min-width: 0; min-height: 0; width: 100%; height: 100%; }
.win-designer__stretch { flex: 1 1 auto; min-width: 0; min-height: 0; }
.win-designer__details { display: flex; flex-direction: column; gap: 8px; padding: 8px; overflow: auto; background: var(--d-panel); font-size: 13px; }
.win-designer__details .win-groupbox:has(> legend) { position: relative; margin-block-start: 20px; }
.win-designer__details .win-groupbox > legend { position: absolute; inset-block-end: calc(100% + 4px); inset-inline-start: 0; padding: 0; }
.win-designer__palette { flex: 1; display: flex; flex-direction: column; gap: 4px; min-height: 0; overflow: auto; }
.win-designer__palette-groups { overflow-y: auto; scrollbar-gutter: stable; min-height: 0; padding-inline-end: 8px; }
.win-designer__palette-group > summary { cursor: default; padding: 2px 0; font-weight: bold; }
.win-designer__palette-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 76px), 1fr)); gap: 4px; align-content: start; padding-bottom: 4px; }
:deep(.win-dock__panel[data-view="tiles"]) .win-designer__palette-list { grid-template-columns: repeat(auto-fill, min(100%, var(--panel-tile))); }
:deep(.win-dock__panel[data-view="tiles"]) .win-designer__palette-item { aspect-ratio: 4 / 5; display: flex; flex-direction: column; justify-content: center; gap: 8px; white-space: normal; }
:deep(.win-dock__panel[data-view="columns"]) .win-designer__palette-groups { display: flex; flex: 1; overflow-x: auto; overflow-y: hidden; gap: 16px; }
:deep(.win-dock__panel[data-view="columns"]) .win-designer__palette-group { flex: 0 0 auto; display: flex; flex-direction: column; height: 100%; }
:deep(.win-dock__panel[data-view="columns"]) .win-designer__palette-group[open] .win-designer__palette-list { flex: 1; min-height: 0; grid-auto-flow: column; grid-template-columns: none; grid-template-rows: repeat(auto-fill, 28px); grid-auto-columns: max-content; }
.win-designer__palette-group[open]::details-content { display: contents; }
.win-designer__palette-item { min-width: 0; padding: 0 4px; font-size: inherit; cursor: grab; }
.win-designer__palette-item > span:last-child { min-width: 0; overflow-wrap: anywhere; white-space: normal; }
:deep(.win-dock__panel[data-view="list"]) .win-designer__palette-item { min-height: 22px; font-size: 12px; }
.win-designer__hierarchy { flex: 1; display: flex; flex-direction: column; min-height: 0; padding: 4px; font-size: 13px; }
.win-designer__hierarchy-tools { display: flex; gap: 2px; margin-bottom: 4px; }
.win-designer__hierarchy-tools .win-button { min-width: 24px; min-height: 22px; padding: 0 4px; }
.win-designer__tree { flex: 1; min-height: 0; }
.win-designer__tree-item { padding: 1px 4px; border-radius: 3px; cursor: default; white-space: nowrap; }
.win-designer__tree-item--selected { background: var(--d-selected); color: var(--d-selected-ink); }
/* A dot grid on the snap step (8 px), drawn in the text colour so it suits light and dark alike. */
.win-designer__canvas {
	position: relative;
	flex: 1 1 auto;
	min-width: 0;
	min-height: 0;
	width: 100%;
	height: 100%;
	display: flex;
	flex-direction: column;
	overflow: hidden;
	padding: 16px;
	background-color: var(--d-surface);
	background-image: radial-gradient(color-mix(in srgb, var(--d-ink) 42%, transparent) 1.25px, transparent 1.6px);
	background-size: 8px 8px;
	background-position: 16px 16px;
}
.win-designer__stage { position: relative; flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; overflow: hidden; }
.win-designer__player { position: absolute; left: 50%; top: 50%; z-index: 5; border: 0; background: transparent; transform: translate(-50%, -50%); }
.win-designer__ghost { position: fixed; z-index: 80; box-sizing: border-box; transform: translate(-50%, -50%) scale(0.92); opacity: 0.72; pointer-events: none; border: 1px solid var(--accent, var(--d-selected)); background: color-mix(in srgb, var(--accent, var(--d-selected)) 28%, transparent); border-radius: 6px; }
.win-designer-root :deep(.win-designer__lifting) { opacity: 0.35; transform: scale(0.94); transition: transform 140ms ease, opacity 140ms ease; }
.win-designer-root :deep(.win-designer__settling) { transition: transform 200ms ease, opacity 200ms ease; }
.win-designer__fit { position: relative; flex: 0 0 auto; }
.win-designer__frame { position: absolute; top: 0; left: 0; transform-origin: top left; overflow: hidden; border: 2px solid var(--d-selected); box-shadow: 0 0 0 1px var(--d-ink); background: var(--d-panel); }
.win-designer__screen-tag { position: absolute; top: 4px; right: 6px; z-index: 4; font-size: 11px; color: var(--d-muted); pointer-events: none; }
.win-designer-root :deep(.win-menu__levels) { z-index: 40; }
.win-designer-root :deep(.win-menu) { background: var(--d-panel); color: var(--d-ink); border: 1px solid var(--d-line); box-shadow: 2px 2px 8px rgb(0 0 0 / 30%); }
.win-designer-root :deep(.win-menu__item) { color: var(--d-ink); }
.win-designer-root :deep(.win-menu__item--highlighted),
.win-designer-root :deep(.win-menu__item:hover:not(.win-menu__item--disabled)) { background: var(--d-selected); color: var(--d-selected-ink); }
.win-designer-root :deep(.win-menu__separator) { background: var(--d-line); }
.win-designer__log { position: absolute; right: 8px; bottom: 8px; width: 260px; max-height: 40%; margin: 0; padding: 4px 4px 4px 18px; overflow: auto; background: var(--d-panel); color: var(--d-ink); border: 1px solid var(--d-line); border-radius: 4px; font: 11px "Lucida Console", monospace; user-select: text; }
.win-designer__details label { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: center; gap: 4px; margin: 4px 0; }
.win-designer__details .win-textbox { min-width: 0; width: 100%; }
.win-designer__items { margin: 3px 0; }
.win-designer__item { grid-template-columns: 24px 1fr !important; }
.win-designer__field--invalid { outline: 2px solid #d40000 !important; outline-offset: -1px; }
.win-designer__prop--boolean { grid-template-columns: 90px auto !important; justify-content: start; }
.win-designer__hint { color: var(--d-muted); }
.win-designer__center { display: flex; flex-direction: column; min-width: 0; min-height: 0; width: 100%; height: 100%; }
.win-designer__views { padding: 4px 8px; border-bottom: 1px solid var(--d-line); background: var(--d-panel); }
.win-designer__view-button.win-button { min-width: 0; min-height: 20px; height: 20px; padding: 0 8px; font-size: 12px; }
.win-designer__view-button.win-button[aria-pressed="true"] { background: var(--d-selected); color: var(--d-selected-ink); }
.win-designer__center > .win-designer__canvas { flex: 1; }
/* The design and, beside it on any side, the code: a splitter between. */
.win-designer__work { display: flex; flex: 1; min-width: 0; min-height: 0; }
.win-designer__work--code-top, .win-designer__work--code-bottom { flex-direction: column; }
.win-designer__work--code-left, .win-designer__work--code-top { flex-direction: row-reverse; }
.win-designer__work--code-top { flex-direction: column-reverse; }
.win-designer__design { display: flex; flex: 1; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; }
.win-designer__design > .win-designer__canvas { flex: 1; }
.win-designer__code-docked { display: flex; flex-direction: column; flex-shrink: 0; min-width: 0; min-height: 0; border: 1px solid var(--d-line); background: var(--d-panel); }
.win-designer__nodes { display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); }
.win-designer__nodes:has(.win-designer__code) { grid-template-columns: minmax(0, 1fr) minmax(260px, 38%); }
.win-designer__nodes > * { min-height: 0; min-width: 0; }
.win-designer__code { margin: 0; padding: 10px; overflow: auto; border-left: 1px solid var(--d-line); background: var(--d-field); color: var(--d-ink); font: 12px/1.5 "Cascadia Code", Consolas, "Lucida Console", monospace; white-space: pre; tab-size: 4; user-select: text; }
.win-designer__geometry { display: grid; grid-template-columns: 90px 1fr; align-items: center; gap: 4px; margin: 3px 0; }
.win-designer__canvas-toolbar { position: relative; display: flex; flex: 0 0 auto; justify-content: flex-end; align-items: center; min-height: 32px; margin-bottom: 8px; }
.win-designer__transport { position: absolute; left: 50%; top: 0; display: flex; gap: 4px; transform: translateX(-50%); }
.win-designer__transport .win-button { min-height: 22px; padding: 0 8px; font-size: 12px; background: color-mix(in srgb, var(--accent, var(--d-selected)) 55%, var(--d-panel)); color: var(--d-ink); border-color: var(--accent, var(--d-selected)); }
.win-designer__transport--on { background: var(--accent, var(--d-selected)) !important; color: var(--d-selected-ink, #fff) !important; }
.win-designer__screen { display: inline-flex; align-items: center; gap: 8px; margin: 0; }
.win-designer__screen-label { font-size: 0.85em; color: var(--d-muted); }
.win-designer__tabs { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; }
.win-designer__code-view { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.win-designer__row { display: flex; gap: 4px; align-items: center; }
.win-designer__row .win-textbox { width: 0; flex: 1; }
.win-designer__file { display: inline-flex; align-items: center; justify-content: center; }
.win-designer__sprite-preview { max-width: 100%; max-height: 64px; margin: 4px 0; image-rendering: pixelated; border: 1px dashed var(--d-line); }
</style>
