// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSUiDocument } from "@cse/ui";
import { expect, it, vi } from "vitest";
import type { IEditorPluginHost } from "../../../Modules/Shell/Source/EditorPlugin";
import { OpenDetachedPlugin } from "../Source/EditorDetachedPlugin";

it("closes the detached plugin after its window closes", () => {
	const close = vi.fn();
	const status = vi.fn();
	const main = vi.fn((host: IEditorPluginHost) => {
		host.Status("Ready");
		host.RemoveTab("old");
		host.AddTab({ Id: "tab", Label: "Tab", Text: "" });
	});
	const on = vi.fn<(event: string, listener: () => void) => void>();
	const open = vi.fn(() => ({ Events: { On: on } }) as unknown as CSUiDocument);
	OpenDetachedPlugin({ Id: "plugin", Label: "Plugin", EnabledByDefault: true, main, close }, open, status);

	expect(status).toHaveBeenCalledWith("Ready");
	expect(open).toHaveBeenCalledWith("");
	expect(on.mock.calls[0]?.[0]).toBe("closed");
	expect(close).not.toHaveBeenCalled();
	on.mock.calls[0]![1]();
	expect(close).toHaveBeenCalledExactlyOnceWith(main.mock.calls[0]![0]);
});

it("closes a plugin that did not publish a tab without opening a window", () => {
	const main = vi.fn<(host: IEditorPluginHost) => void>();
	const close = vi.fn();
	const open = vi.fn(() => null);
	const plugin = { Id: "plugin", Label: "Plugin", EnabledByDefault: true, main, close };
	OpenDetachedPlugin(plugin, open, vi.fn());
	expect(open).not.toHaveBeenCalled();
	expect(close).toHaveBeenCalledExactlyOnceWith(main.mock.calls[0]![0]);

	main.mockImplementation((host) => host.AddTab({ Id: "tab", Label: "Tab", Text: "content" }));
	OpenDetachedPlugin(plugin, open, vi.fn());
	expect(open).toHaveBeenCalledWith("content");
	expect(close).toHaveBeenCalledTimes(2);
	expect(close).toHaveBeenLastCalledWith(main.mock.calls[1]![0]);
});
