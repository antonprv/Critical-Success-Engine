// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { CSCodeSession, CSMemoryCodeHost, CodeSession, MemoryCodeHost } from "../Source/Code/CodeSession";
import { CSMonacoView, MonacoView } from "../Source/Code/MonacoView";
import { CSDesignerController, DesignerController } from "../Source/DesignerController";
import { CSDesignerGraph, DesignerGraph } from "../Source/DesignerGraph";
import { CSDesignerHistory, DesignerHistory } from "../Source/DesignerHistory";
import { CSLoginDialogScript, LoginDialogScript } from "../Source/Examples/LoginDialog";
import { CSProjectSession, ProjectSession } from "../Source/Project";

describe("UI Designer class names", () => {
	it("names the canonical designer constructors", () => {
		for (const [name, constructor, legacy] of [
			["CSMemoryCodeHost", CSMemoryCodeHost, MemoryCodeHost],
			["CSCodeSession", CSCodeSession, CodeSession],
			["CSMonacoView", CSMonacoView, MonacoView],
			["CSDesignerController", CSDesignerController, DesignerController],
			["CSDesignerGraph", CSDesignerGraph, DesignerGraph],
			["CSDesignerHistory", CSDesignerHistory, DesignerHistory],
			["CSLoginDialogScript", CSLoginDialogScript, LoginDialogScript],
			["CSProjectSession", CSProjectSession, ProjectSession],
		] as const) {
			expect(constructor.name).toBe(name);
			expect(legacy).toBe(constructor);
		}
	});
});
