// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";

it("uses the canonical scene document constructor", async () => {
	const api = await import("../Source/EditorSceneDocuments");
	expect(api.EditorSceneDocuments).toBe(api.CSEditorSceneDocuments);
	expect(api.CSEditorSceneDocuments.name).toBe("CSEditorSceneDocuments");
});
