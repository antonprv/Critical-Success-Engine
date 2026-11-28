// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { BindingDevice, BindingOptions, Devices } from "../Source/InputBindingOptions";
import { InputMapsModel, type InputDraft } from "../Source/InputMapsModel";

it("uses the canonical input map constructor", async () => {
	const api = await import("../Source/InputMapsModel");
	expect(api.InputMapsModel).toBe(api.CSInputMapsModel);
	expect(api.CSInputMapsModel.name).toBe("CSInputMapsModel");
});

function Files(): InputDraft[] {
	return [{ Path: "Content/Input/Game.input.json", Value: {
		FileVersion: 1, Name: "Game", DefaultMap: "Walk", ActionMaps: [{ Name: "Walk", Actions: [{ Name: "Jump", Label: "Jump", Category: "Movement", Default: { Keyboard: ["Space", "KeyJ"], Gamepad: "Pad:A" } }] }],
	} }];
}

it("adds unlimited additional buttons without changing the original slots", () => {
	const model = new InputMapsModel(Files()); const action = model.Files[0]!.Value.ActionMaps[0]!.Actions[0]!;
	for (const code of ["Mouse0", "KeyK", "Pad:B", "Mouse1"]) model.SetBinding(action, model.AddBinding(action), code);
	expect(model.Rows(action.Default).map((row) => row.Code)).toEqual(["Space", "KeyJ", "Pad:A", "Mouse0", "KeyK", "Pad:B", "Mouse1"]);
	model.RemoveBinding(action, model.Rows(action.Default)[0]!);
	expect(action.Default.Keyboard).toEqual(["", "KeyJ"]);
	model.RemoveBinding(action, model.Rows(action.Default).find((row) => row.Code === "Pad:B")!);
	expect(action.Default.Additional).toEqual(["Mouse0", "KeyK", "Mouse1"]);
});

it("preserves legacy slots, keeps a cleared row editable and removes the last extra slot", () => {
	const files = Files();
	const map = files[0]!.Value.ActionMaps[0]!;
	const legacy = '[{"Name":"Run"},{"Name":"Walk","Default":{"Gamepad":"Pad:B"}},{"Name":"Turn","Default":{"Keyboard":["KeyT",""]}}]';
	map.Actions.push(...JSON.parse(legacy) as typeof map.Actions);
	const model = new InputMapsModel(files);
	expect(map.Actions.slice(1)).toMatchObject([
		{ Label: "Run", Category: "", Default: { Keyboard: ["", ""], Gamepad: "" } },
		{ Default: { Keyboard: ["", ""], Gamepad: "Pad:B" } },
		{ Default: { Keyboard: ["KeyT", ""], Gamepad: "" } },
	]);
	const gamepad = map.Actions[2]!;
	const row = model.Rows(gamepad.Default)[0]!;
	model.SetBinding(gamepad, row, "");
	expect(model.Rows(gamepad.Default)).toEqual([{ Kind: "Gamepad", Index: 0, Code: "" }]);
	model.SetBinding(gamepad, row, "");
	model.RemoveBinding(gamepad, row);
	expect(model.Rows(gamepad.Default)).toEqual([]);
	const extra = model.AddBinding(gamepad);
	model.RemoveBinding(gamepad, extra);
	expect(gamepad.Default).not.toHaveProperty("Additional");
	model.RemoveAction(map, gamepad);
	expect(map.Actions.map(({ Name }) => Name)).toEqual(["Jump", "Run", "Turn"]);
});

it("bounds undo history and invalidates redo only for a real edit", () => {
	const model = new InputMapsModel(Files());
	model.Undo();
	model.Redo();
	for (let index = 1; index <= 101; index++) {
		model.Change(() => { model.Files[0]!.Value.Name = `Game${index}`; });
	}
	for (let index = 0; index < 100; index++) model.Undo();
	expect(model.CanUndo).toBe(false);
	expect(model.Files[0]!.Value.Name).toBe("Game1");
	model.Change(() => {});
	expect(model.CanRedo).toBe(true);
	model.Change(() => { model.Files[0]!.Value.Name = "Alternate"; });
	expect(model.CanRedo).toBe(false);
	const file = model.Files[0]!;
	model.RenameMap(file, file.Value.ActionMaps[0]!, "Ground");
	model.AddMap(file);
	model.AddMap(file);
	const extra = file.Value.ActionMaps[2]!;
	expect(extra.Name).toBe("NewMap2");
	model.RenameMap(file, extra, "Air");
	model.RemoveMap(file, extra);
	expect(file.Value.DefaultMap).toBe("Ground");
});

it("uses runtime binding codes for editor device and direction options", () => {
	expect(Devices.map(({ Value }) => Value)).toEqual(["Keyboard", "Mouse", "Joystick"]);
	expect(["KeyW", "Mouse0", "Pad:A"].map(BindingDevice)).toEqual(["Keyboard", "Mouse", "Joystick"]);
	expect(BindingOptions("Mouse")).toEqual(expect.arrayContaining([
		{ Value: "Mouse0", Label: "Left button" },
		{ Value: "Mouse:Wheel-", Label: "Wheel · up (−)" },
		{ Value: "Mouse:Y+", Label: "Y axis · down (+)" },
	]));
	expect(BindingOptions("Joystick")).toEqual(expect.arrayContaining([
		{ Value: "Pad:A", Label: "A" },
		{ Value: "Pad:RightStickDown", Label: "Right Stick Down" },
	]));
});

it("keeps map defaults valid and can undo deletion with all unknown fields", () => {
	const files = Files();
	(files[0]!.Value as unknown as Record<string, unknown>)["PluginData"] = { Keep: true };
	const model = new InputMapsModel(files), file = model.Files[0]!;
	model.AddMap(file); const map = file.Value.ActionMaps[1]!;
	model.AddAction(map); model.AddAction(map);
	expect(map.Actions.map((action) => action.Name)).toEqual(["NewAction", "NewAction2"]);
	model.Change(() => { file.Value.DefaultMap = map.Name; }); model.RenameMap(file, map, "Drive");
	expect(file.Value.DefaultMap).toBe("Drive");
	model.RemoveMap(file, map); expect(file.Value.DefaultMap).toBe("Walk");
	model.Undo(); expect(model.Files[0]!.Value.DefaultMap).toBe("Drive");
	expect(model.Files[0]!.Value).toHaveProperty("PluginData.Keep", true);
	model.Redo(); expect(model.Files[0]!.Value.ActionMaps).toHaveLength(1);
	model.RemoveMap(model.Files[0]!, model.Files[0]!.Value.ActionMaps[0]!);
	expect(model.Files[0]!.Value.ActionMaps).toHaveLength(1);
});
