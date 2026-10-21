// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ApplyRules } from "@cse/core/build";
import { describe, expect, it } from "vitest";
import UIGame from "../Source/Runtime/UIGame.Build";
import UIHost from "../Source/Runtime/UIHost.Build";

describe("the UI plugin's modules", () => {
	it("each have a rules file next to its entry: on top of the engine, on every platform", () => {
		const target = { Platform: "Web", Configuration: "Prod", Target: "Game" } as const;
		for (const rules of [UIHost, UIGame]) {
			expect(ApplyRules(rules, target, "UI")).toEqual({ Public: ["Engine"], Private: [] });
			expect(ApplyRules(rules, { ...target, Platform: "Desktop" }, "UI")).toEqual({ Public: ["Engine"], Private: [] });
		}
		// the .cseplugin only lists the modules: their dependencies are the rules files'
		const plugin = JSON.parse(readFileSync(join(__dirname, "../UI.cseplugin"), "utf8")) as { Modules: Record<string, unknown>[]; };
		expect(plugin.Modules.map((module) => module["Dependencies"])).toEqual([undefined, undefined]);
	});
});
