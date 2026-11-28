// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";

it("uses the canonical project preview constructor", async () => {
	const api = await import("../Source/EditorProjectPreview");
	expect(api.EditorProjectPreview).toBe(api.CSEditorProjectPreview);
	expect(api.CSEditorProjectPreview.name).toBe("CSEditorProjectPreview");
});
