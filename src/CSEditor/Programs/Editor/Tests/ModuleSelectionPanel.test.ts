// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { flushPromises, mount } from "@vue/test-utils";
import { expect, it, vi } from "vitest";
import ModuleSelectionPanel from "../UIComponents/ModuleSelectionPanel.vue";

function Options(active: string) {
	return Response.json({
		Modules: ["Moon", "Shared"], Active: active,
		Selection: {
			Path: `Source/${active}.rules`, Expected: "old",
			Choices: [
				{ Name: "Engine", Direct: true, Required: true },
				{ Name: "Physics", Direct: active === "Shared", Required: false },
			],
		},
	});
}

it("switches modules and restores the saved selection when discarding a draft", async () => {
	const fetchOptions = vi.fn(async (url: string) => Options(url.includes("Shared") ? "Shared" : "Moon"));
	vi.stubGlobal("fetch", fetchOptions);
	const view = mount(ModuleSelectionPanel);
	try {
		await flushPromises();
		const select = view.get("select");
		expect(view.get('[role="checkbox"][aria-label="Engine"]').attributes("aria-disabled")).toBe("true");
		expect(view.text()).toContain("Required by the project");
		await view.get('[role="checkbox"][aria-label="Physics"]').trigger("click");
		expect(select.attributes("disabled")).toBeDefined();
		const discard = () => view.get(".editor-module-selection__actions button:last-child");
		await discard().trigger("click");
		expect(view.get('[role="checkbox"][aria-label="Physics"]').attributes("aria-checked")).toBe("false");
		await select.setValue("Shared");
		await flushPromises();
		expect(fetchOptions).toHaveBeenLastCalledWith("/cse-module-selection?module=Shared");
		expect(view.text()).toContain("Source/Shared.rules");
		expect(view.get('[role="checkbox"][aria-label="Physics"]').attributes("aria-checked")).toBe("true");
		await view.get('[role="checkbox"][aria-label="Physics"]').trigger("click");
		expect(view.get('[role="checkbox"][aria-label="Physics"]').attributes("aria-checked")).toBe("false");
		await discard().trigger("click");
		expect(view.get('[role="checkbox"][aria-label="Physics"]').attributes("aria-checked")).toBe("true");
	} finally { view.unmount(); vi.unstubAllGlobals(); }
});

it("reports load and save failures and distinguishes a saved write whose reload failed", async () => {
	const fetchOptions = vi.fn()
		.mockResolvedValueOnce(Options("Moon"))
		.mockResolvedValueOnce(Response.json({ Error: "Shared rules cannot be edited." }, { status: 422 }))
		.mockResolvedValueOnce(Response.json({}, { status: 503 }))
		.mockResolvedValueOnce(Response.json({}, { status: 500 }))
		.mockRejectedValueOnce(new Error("Offline"))
		.mockResolvedValueOnce(Response.json({}))
		.mockRejectedValueOnce(new Error("Reload offline"));
	vi.stubGlobal("fetch", fetchOptions);
	const view = mount(ModuleSelectionPanel);
	try {
		await flushPromises();
		const status = () => view.get('[role="status"]').text();
		await view.get("select").setValue("Shared");
		await flushPromises();
		expect(status()).toBe("Shared rules cannot be edited.");
		expect(view.text()).toContain("Source/Moon.rules");
		await view.get("select").trigger("change");
		await flushPromises();
		expect(status()).toBe("Could not load project modules.");
		await view.get('[role="checkbox"][aria-label="Physics"]').trigger("click");
		const save = () => view.get(".editor-module-selection__actions button:first-child");
		for (let attempt = 0; attempt < 2; attempt++) {
			await save().trigger("click");
			await flushPromises();
			expect(status()).toBe("Could not save module rules.");
			expect(view.emitted("saved")).toBeUndefined();
			expect(view.get('[role="checkbox"][aria-label="Physics"]').attributes("aria-checked")).toBe("true");
		}
		await save().trigger("click");
		await flushPromises();
		expect(view.emitted("saved")).toHaveLength(1);
		expect(status()).toBe("Rules saved. Reopen the module list to refresh it.");
		expect(view.find(".editor-module-selection__actions").exists()).toBe(false);
	} finally { view.unmount(); vi.unstubAllGlobals(); }
});

it("deduplicates rapid save clicks and retains the host message if the reloaded rules are read-only", async () => {
	const fetchOptions = vi.fn()
		.mockResolvedValueOnce(Options("Moon"))
		.mockResolvedValueOnce(Response.json({}))
		.mockResolvedValueOnce(Response.json({
			Modules: ["Moon", "Shared"], Active: "Moon", Message: "Open the rules in Code to edit them.",
		}));
	vi.stubGlobal("fetch", fetchOptions);
	const view = mount(ModuleSelectionPanel);
	try {
		await flushPromises();
		await view.get('[role="checkbox"][aria-label="Physics"]').trigger("click");
		const save = view.get<HTMLButtonElement>(".editor-module-selection__actions button:first-child").element;
		save.click();
		save.click();
		await flushPromises();
		expect(fetchOptions.mock.calls.map(([url]) => url)).toEqual([
			"/cse-module-selection", "/cse-module-selection", "/cse-module-selection?module=Moon",
		]);
		expect(view.emitted("saved")).toHaveLength(1);
		expect(view.get('[role="status"]').text()).toBe("Open the rules in Code to edit them.");
		expect(view.find(".editor-module-selection__actions").exists()).toBe(false);
	} finally { view.unmount(); vi.unstubAllGlobals(); }
});
