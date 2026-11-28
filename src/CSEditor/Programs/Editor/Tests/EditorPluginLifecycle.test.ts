// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it, vi } from "vitest";
import { EditorPluginLifecycle } from "../Source/EditorPluginLifecycle";

it("uses the canonical plugin lifecycle constructor", async () => {
	const api = await import("../Source/EditorPluginLifecycle");
	expect(api.EditorPluginLifecycle).toBe(api.CSEditorPluginLifecycle);
	expect(api.CSEditorPluginLifecycle.name).toBe("CSEditorPluginLifecycle");
});

it("closes only started plugins and does not close them twice", () => {
	const first = { Id: "First", Label: "First", EnabledByDefault: true, main: vi.fn(), close: vi.fn() };
	const second = { ...first, Id: "Second", main: vi.fn(), close: vi.fn() };
	const host = { AddTab: vi.fn(), RemoveTab: vi.fn(), Status: vi.fn() };
	const lifecycle = new EditorPluginLifecycle([first, second], () => host);
	const beforeClose = vi.fn();

	lifecycle.Sync((id) => id === first.Id, beforeClose);
	lifecycle.Sync((id) => id === first.Id, beforeClose);
	lifecycle.Dispose();
	lifecycle.Dispose();

	expect(first.main).toHaveBeenCalledExactlyOnceWith(host);
	expect(first.close).toHaveBeenCalledExactlyOnceWith(host);
	expect(second.main).not.toHaveBeenCalled();
	expect(second.close).not.toHaveBeenCalled();
	expect(beforeClose).not.toHaveBeenCalled();
});
