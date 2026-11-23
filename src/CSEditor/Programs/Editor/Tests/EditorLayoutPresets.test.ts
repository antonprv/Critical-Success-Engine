// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { ReadLayoutPresets } from "../Source/EditorLayoutPresets";

it("keeps saved dock presets in order and ignores malformed entries", () => {
	const first = { Name: "First", Splits: { CenterSplit: [0.5, 0.5] }, Hidden: [], Console: false };
	const second = { ...first, Name: "Second", Console: true };
	expect(ReadLayoutPresets(null)).toEqual([]);
	expect(ReadLayoutPresets([
		null, "old", [], { ...first, Name: 1 }, { ...first, Splits: 1 },
		{ ...first, Splits: null }, { ...first, Splits: [] }, { ...first, Hidden: "" },
		{ ...first, Console: 1 }, first, second,
	])).toEqual([first, second]);
});
