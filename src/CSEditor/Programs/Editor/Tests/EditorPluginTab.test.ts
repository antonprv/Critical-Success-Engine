// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";

it("uses the canonical plugin tab constructor", async () => {
	const api = await import("../Source/EditorPluginTab");
	expect(api.EditorPluginTab).toBe(api.CSEditorPluginTab);
	expect(api.CSEditorPluginTab.name).toBe("CSEditorPluginTab");
});
