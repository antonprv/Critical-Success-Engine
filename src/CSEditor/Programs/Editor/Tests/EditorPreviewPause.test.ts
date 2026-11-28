// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { EditorPreviewPause } from "../Source/EditorPreviewPause";

it("uses the canonical preview pause constructor", async () => {
	const api = await import("../Source/EditorPreviewPause");
	expect(api.EditorPreviewPause).toBe(api.CSEditorPreviewPause);
	expect(api.CSEditorPreviewPause.name).toBe("CSEditorPreviewPause");
});

it("serializes requests and ignores stale replies across previews", () => {
	const pause = new EditorPreviewPause();
	expect(pause.Begin()).toBeNull();
	pause.Reset(false);
	const first = pause.Begin()!;
	expect(first.paused).toBe(true);
	expect(pause.Begin()).toBeNull();
	pause.Reset(null);
	expect(pause.Finish({ id: first.id, ok: true })).toBeNull();
	pause.Reset(false);
	const second = pause.Begin()!;
	expect(second.id).toBeGreaterThan(first.id);
	expect(pause.Finish({ id: first.id, ok: true })).toBeNull();
	expect(pause.Finish({ id: second.id, ok: true })).toEqual(second);
	expect(pause.Paused).toBe(true);
	const resume = pause.Begin()!;
	expect(resume.paused).toBe(false);
	expect(pause.Finish({ id: resume.id, ok: false })).toEqual(resume);
	expect(pause.Paused).toBeNull();
	expect(pause.CanRequest).toBe(false);
});
