// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { InputMapsModel, type InputDraft } from "../Source/InputMapsModel";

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
