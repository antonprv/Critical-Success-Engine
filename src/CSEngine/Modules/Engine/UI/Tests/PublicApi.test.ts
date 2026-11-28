// @vitest-environment jsdom
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { CSGameButtonController, GameButtonController } from "../Source/Controls/GameButtonController";
import { CSJoystickController, JoystickController } from "../Source/Controls/JoystickController";
import { CSToastController } from "../Source/Controls/ToastController";
import { ControlsScreen } from "../Source/Runtime/ControlsScreen";
import { EngineScreens } from "../Source/Runtime/EngineScreens";
import { GameUi } from "../Source/Runtime/GameUi";
import GameUiModule, { GameUiInstaller, GameUiModule as NamedGameUiModule } from "../Source/Runtime/GameUiModule";
import UiHostModule, { UiHostModule as NamedUiHostModule } from "../Source/Runtime/UiHostModule";
import { LoadingScreen } from "../Source/Runtime/LoadingScreen";
import { SettingsScreen } from "../Source/Runtime/SettingsScreen";
import { TouchControls } from "../Source/Runtime/TouchControls";
import { UiHostBridge } from "../Source/Runtime/UiHostBridge";
import * as Ui from "../Source/index";

describe("@cse/core/ui", () => {
	it("exports canonical graph and widget enum names", () => {
		expect(Ui).toHaveProperty("EGraphNodeKind.Event", "event");
		expect(Ui).toHaveProperty("EWidgetType.Button", "button");
		expect(Ui).toHaveProperty("EActionType.CloseForm", "close-form");
		expect(Ui).toHaveProperty("EVariableKind.Boolean", "boolean");
		expect(Ui).toHaveProperty("ECompare.Equal", "==");
		expect(Ui).toHaveProperty("ECheckCondition.Always", "always");
		expect(Ui).toHaveProperty("EPropKind.Choice", "choice");
		for (const [api, legacy] of [
			[Ui, "GraphNodeKind"], [Ui, "WidgetType"], [Ui, "ActionType"],
			[Ui, "VariableKind"], [Ui, "Compare"], [Ui, "CheckCondition"],
			[Ui, "PropKind"],
		] as const) {
			expect(Reflect.get(api, `E${legacy}`)).toBe(Reflect.get(api, legacy));
		}
	});

	it("exports canonical anchor and dialog enum names", () => {
		expect(Ui).toHaveProperty("EAnchorMode.Stretch", "stretch");
		expect(Ui).toHaveProperty("EDialogResult.Cancel", "Cancel");
		for (const [api, current, legacy] of [
			[Ui, "EAnchorMode", "AnchorMode"],
			[Ui, "EDialogResult", "DialogResult"],
		] as const) {
			expect(Reflect.get(api, current)).toBe(Reflect.get(api, legacy));
		}
	});

	it("exposes the same document and Quasar constructors under both names", () => {
		for (const name of [
			"DialogService", "FormClosingEvent", "GraphRunner", "MemoryStore", "ProjectComponentController",
			"QuasarController", "QuasarServices", "UiDocument", "UiManager", "ValidationContext", "WidgetRegistry",
		] as const) expect(Reflect.get(Ui, `CS${name}`), name).toBe(Ui[name]);
	});

	it("names the canonical document constructors", () => {
		for (const [name, constructor] of [
			["CSDialogService", Ui.CSDialogService],
			["CSFormClosingEvent", Ui.CSFormClosingEvent],
			["CSGraphRunner", Ui.CSGraphRunner],
			["CSWidgetRegistry", Ui.CSWidgetRegistry],
			["CSUiDocument", Ui.CSUiDocument],
			["CSUiManager", Ui.CSUiManager],
		] as const) expect(constructor.name).toBe(name);
	});

	it("names the canonical document and Quasar constructors", () => {
		for (const [name, constructor] of [
			["CSMemoryStore", Ui.CSMemoryStore],
			["CSProjectComponentController", Ui.CSProjectComponentController],
			["CSQuasarController", Ui.CSQuasarController],
			["CSQuasarServices", Ui.CSQuasarServices],
			["CSValidationContext", Ui.CSValidationContext],
		] as const) expect(constructor.name).toBe(name);
	});

	it("exports the same script constructors under the established and canonical names", () => {
		expect(Ui.CSUiScript).toBe(Ui.UiScript);
		expect(Ui.CSUiScriptRegistry).toBe(Ui.UiScriptRegistry);
	});

	it("names the canonical script and control-base constructors", () => {
		for (const [name, constructor] of [
			["CSControlBase", Ui.CSControlBase],
			["CSUiScript", Ui.CSUiScript],
			["CSUiScriptRegistry", Ui.CSUiScriptRegistry],
		] as const) expect(constructor.name).toBe(name);
	});

	it("names the canonical runtime constructors", () => {
		for (const [name, constructor] of [
			["CSGameUi", GameUi],
			["CSGameUiInstaller", GameUiInstaller],
			["CSEngineScreens", EngineScreens],
			["CSUiHostBridge", UiHostBridge],
			["CSTouchControls", TouchControls],
			["CSSettingsScreen", SettingsScreen],
			["CSLoadingScreen", LoadingScreen],
			["CSControlsScreen", ControlsScreen],
		] as const) expect(constructor.name).toBe(name);
	});

	it("names the canonical UI module constructors", () => {
		expect(GameUiModule.name).toBe("CSGameUiModule");
		expect(UiHostModule.name).toBe("CSUiHostModule");
		expect(NamedGameUiModule).toBe(GameUiModule);
		expect(NamedUiHostModule).toBe(UiHostModule);
	});

	it("exposes the same control constructors under both sets of names", () => {
		for (const name of [
			"ButtonController", "CheckBoxController", "ComboBoxController", "DataGridController",
			"DevConsoleController", "FrameTrackController",
			"LabelController", "LineChartController", "ListViewController", "MenuController",
			"MessageBoxController", "ProgressBarController", "RadioGroupController", "ScrollBarController",
			"SliderController", "SolutionTreeController", "SpinnerController", "SplitController",
			"SplitterController", "StatOverlayController", "StatusBarController", "TabsController",
			"TabSelectingEvent", "TextBoxController", "TimingViewController", "ToolbarController",
			"TooltipController", "TreeViewController", "WindowController", "WindowManager",
		] as const) expect(Reflect.get(Ui, `CS${name}`), name).toBe(Ui[name]);
		expect(CSGameButtonController).toBe(GameButtonController);
		expect(CSJoystickController).toBe(JoystickController);
	});

	it("names the canonical control constructors", () => {
		for (const [name, constructor] of [
			["CSButtonController", Ui.CSButtonController],
			["CSCheckBoxController", Ui.CSCheckBoxController],
			["CSComboBoxController", Ui.CSComboBoxController],
			["CSDataGridController", Ui.CSDataGridController],
			["CSDevConsoleController", Ui.CSDevConsoleController],
			["CSGameButtonController", CSGameButtonController],
			["CSJoystickController", CSJoystickController],
			["CSLabelController", Ui.CSLabelController],
			["CSFrameTrackController", Ui.CSFrameTrackController],
			["CSLineChartController", Ui.CSLineChartController],
			["CSListViewController", Ui.CSListViewController],
			["CSMenuController", Ui.CSMenuController],
			["CSMessageBoxController", Ui.CSMessageBoxController],
			["CSProgressBarController", Ui.CSProgressBarController],
			["CSRadioGroupController", Ui.CSRadioGroupController],
			["CSScrollBarController", Ui.CSScrollBarController],
			["CSSliderController", Ui.CSSliderController],
			["CSSolutionTreeController", Ui.CSSolutionTreeController],
			["CSSpinnerController", Ui.CSSpinnerController],
			["CSSplitController", Ui.CSSplitController],
			["CSSplitterController", Ui.CSSplitterController],
			["CSStatOverlayController", Ui.CSStatOverlayController],
			["CSStatusBarController", Ui.CSStatusBarController],
			["CSTabSelectingEvent", Ui.CSTabSelectingEvent],
			["CSTabsController", Ui.CSTabsController],
			["CSTextBoxController", Ui.CSTextBoxController],
			["CSTimingViewController", Ui.CSTimingViewController],
			["CSToastController", CSToastController],
			["CSToolbarController", Ui.CSToolbarController],
			["CSTooltipController", Ui.CSTooltipController],
			["CSTreeViewController", Ui.CSTreeViewController],
			["CSWindowController", Ui.CSWindowController],
			["CSWindowManager", Ui.CSWindowManager],
		] as const) expect(constructor.name).toBe(name);
	});

	it("exposes what games, generated code and editor modules build on", () => {
		for (const name of [
			"UiDocument", "UiScript", "UiScriptRegistry", "ParseLayout", "SerializeLayout", "NewLayout", "CreateNode", "BuiltInWidgets",
			"WidgetRegistry", "GraphRunner", "ParseGraph", "Chain", "Actions", "DialogService", "DialogResults", "ValidationContext",
			"NodeStyle", "Reanchor", "SkinPresets", "GenerateSkinCss", "ParseSkin", "WinLayoutView", "WinDialogHost", "WinThemeProvider",
			"WinWindow", "WinButton", "WinSplitter", "WinSwitch", "ButtonController", "WindowController", "UseControl", "EventHub",
			"AllThemes", "ToolThemes", "DefaultToolThemeIndex", "TailwindAccents", "UsePointerTracking",
		]) expect(Ui, name).toHaveProperty(name);
	});
});

describe("UiScript helpers (what node graphs and their generated code call)", () => {
	it("a hand-written script uses every helper on its document", async () => {
		const layout = Ui.NewLayout("Helpers");
		layout.Script = "Helpers";
		const window = Ui.CreateNode(Ui.WidgetType.Window, "Settings", 0, 0);
		window.Props["Visible"] = false;
		layout.Root.Children!.push(
			Ui.CreateNode(Ui.WidgetType.Button, "Go", 0, 0), Ui.CreateNode(Ui.WidgetType.CheckBox, "Offline", 0, 0),
			Ui.CreateNode(Ui.WidgetType.TextBox, "Server", 0, 0), Ui.CreateNode(Ui.WidgetType.Label, "Hint", 0, 0), window,
		);
		class Helpers extends Ui.UiScript {
			public override OnConstruct(): void {
				this.On("Go", "click", () => {
					this.Show("Settings");
					this.Hide("Go");
					this.ToggleVisible("Server");
					this.Disable("Offline");
					this.Enable("Offline");
					this.EnabledFollowsCheck("Server", "Offline", true);
					this.SetText("Server", "localhost");
					this.Focus("Offline");
					this.Close(Ui.DialogResult.Retry);
				});
			}
		}
		const document = new Ui.UiDocument(layout, { Scripts: new Ui.UiScriptRegistry().Register("Helpers", Helpers) });
		document.Controller<Ui.ButtonController>("Go").PerformClick();
		expect([
			document.Controller<Ui.WindowController>("Settings").Visible, document.Controller<Ui.ButtonController>("Go").Visible,
			document.Controller<Ui.TextBoxController>("Server").Visible, document.Controller<Ui.CheckBoxController>("Offline").Enabled,
			document.Controller<Ui.TextBoxController>("Server").Enabled, document.Controller<Ui.TextBoxController>("Server").Value,
			document.Controller<Ui.CheckBoxController>("Offline").Focused, document.Result,
		]).toEqual([true, false, false, true, true, "localhost", true, "Retry"]);
	});
});
