// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it, vi } from "vitest";
import { ResolveToolRoute } from "../Source/EditorToolRoute";

it("routes built-in tools and plugins through the editor's available surfaces", () => {
	const plugin = { Id: "sample", Label: "Sample", EnabledByDefault: true, main: vi.fn(), close: vi.fn() };
	const enabled = () => true;
	const disabled = () => false;
	const tab = { Id: "sample-tab", Text: "content" };

	expect(ResolveToolRoute("design", [], null, enabled, disabled, disabled)).toEqual({ Kind: "workspace", Id: "design" });
	expect(ResolveToolRoute("code", [], null, disabled, disabled, disabled)).toEqual({
		Kind: "built-in", Id: "code", Window: { Title: "Code", Name: "DetachedCode", Type: "project:CodeHost" },
	});
	expect(ResolveToolRoute("missing", [plugin], tab, enabled, enabled, enabled)).toBeUndefined();
	expect(ResolveToolRoute("sample", [plugin], tab, enabled, disabled, enabled)).toEqual({ Kind: "disabled", Label: "Sample" });
	expect(ResolveToolRoute("plugin-sample", [plugin], null, disabled, enabled, disabled)).toEqual({ Kind: "plugin", Plugin: plugin });
	expect(ResolveToolRoute("plugin-sample", [plugin], tab, disabled, enabled, enabled)).toEqual({ Kind: "workspace", Id: tab.Id });
	expect(ResolveToolRoute("sample", [plugin], tab, disabled, enabled, disabled)).toEqual({
		Kind: "plugin-tab", Plugin: plugin, Text: tab.Text,
	});
});
