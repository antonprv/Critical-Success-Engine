// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";

it("uses the canonical preview run constructor", async () => {
	const api = await import("../Source/EditorPreviewRun");
	expect(api.EditorPreviewRun).toBe(api.CSEditorPreviewRun);
	expect(api.CSEditorPreviewRun.name).toBe("CSEditorPreviewRun");
});
