// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { DefaultKeymap, PhysicalCode, Pressed, ReadKeymap } from "../Source/EditorKeymap";

describe("editor keymap", () => {
	it("keeps a spare binding empty and matches the physical key", () => {
		const map = DefaultKeymap();
		expect(map["save"]).toEqual({ Primary: "Ctrl+S", Secondary: "" });
		expect(map["content-browser"]!.Secondary).toBe("");
		const event = new KeyboardEvent("keydown", { key: "ы", code: "KeyS", ctrlKey: true });
		expect(PhysicalCode(event)).toBe("KeyS");
		expect(Pressed(map, "save", event)).toBe(true);
		expect(Pressed(map, "undo", event)).toBe(false);
		const saved = ReadKeymap(JSON.stringify({ save: { Primary: "Ctrl+S", Secondary: "Ctrl+Shift+S" }, nope: { Primary: "X" } }));
		expect(saved["save"]).toEqual({ Primary: "Ctrl+S", Secondary: "Ctrl+Shift+S" });
		expect(saved["undo"]!.Secondary).toBe("");
		expect(Pressed(saved, "save", new KeyboardEvent("keydown", { key: "ы", code: "KeyS", ctrlKey: true, shiftKey: true }))).toBe(true);
	});

	it("uses defaults for unreadable saves and invalid fields on known commands", () => {
		for (const source of [undefined, null, false, "", "{", "42", "null"]) {
			expect(ReadKeymap(source)).toEqual(DefaultKeymap());
		}
		const map = ReadKeymap({
			save: { Primary: "not a shortcut", Secondary: "not a shortcut" },
			undo: { Primary: "", Secondary: "" },
			redo: { Primary: 5, Secondary: false },
			copy: null,
			cut: 1,
			unknown: { Primary: "X" },
		});
		expect(map).toEqual(DefaultKeymap());
		expect(Pressed(map, "unknown", new KeyboardEvent("keydown", { code: "KeyX" }))).toBe(false);
	});

	it("falls back to keyboard labels when the event has no physical code", () => {
		for (const [key, code] of [
			["w", "KeyW"], ["5", "Digit5"], [" ", "Space"], ["-", "Minus"],
			["_", "Minus"], ["=", "Equal"], ["+", "Equal"], ["Delete", "Delete"],
		] as const) {
			expect(PhysicalCode({ code: "", key })).toBe(code);
			expect(PhysicalCode({ code: "Unidentified", key })).toBe(code);
		}
		const event = new KeyboardEvent("keydown", { key: "w", code: "Unidentified" });
		expect(Pressed(DefaultKeymap(), "move", event)).toBe(true);
	});
});
