// @vitest-environment jsdom
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mount } from "@vue/test-utils";
import { defineComponent, h, nextTick, ref } from "vue";
import { describe, expect, it } from "vitest";
import WinThemeProvider from "../../Source/Components/WinThemeProvider.vue";
import { HidePortalTheme, PortalHost, ShowPortalTheme, UseKit, type KitContext } from "../../Source/Core/KitContext";
import { AllKits, BabylonThemeClasses, CraftThemeClasses, DefaultBabylonTheme, DefaultCraftTheme, DefaultQuasarTheme, KitLabels, QuasarThemeClasses, EWinKit } from "../../Source/Core/Kits";
import { EWinTheme } from "../../Source/Core/Themes";

describe("the Quasar kit", () => {
	it("is a third kit of its own look, in Quasar's own colours by default", () => {
		expect(AllKits).toEqual([EWinKit.Classic, EWinKit.Tailwind, EWinKit.Bootstrap, EWinKit.Babylon, EWinKit.Craft]);
		expect(KitLabels[EWinKit.Bootstrap]).toBe("Bootstrap");
		expect(KitLabels[EWinKit.Quasar]).toBe("Bootstrap");
		expect(QuasarThemeClasses({ ...DefaultQuasarTheme, Dark: true })).toEqual(["win-kit--bootstrap", "tw-accent--blue", "tw-neutral--gray", "tw-dark"]);
		expect(QuasarThemeClasses({ ...DefaultQuasarTheme, Accent: "emerald" })).toEqual(["win-kit--bootstrap", "tw-accent--emerald", "tw-neutral--gray", "bk-brand--palette"]);
		expect(BabylonThemeClasses(DefaultBabylonTheme)).toEqual(["win-kit--babylon", "tw-accent--indigo", "tw-neutral--zinc", "tw-dark"]);
		expect(BabylonThemeClasses({ ...DefaultBabylonTheme, Accent: "rose", Dark: false })).toEqual(["win-kit--babylon", "tw-accent--rose", "tw-neutral--zinc", "bb-brand--palette"]);
		expect(KitLabels[EWinKit.Craft]).toBe("Craft");
		expect(CraftThemeClasses(DefaultCraftTheme)).toEqual(["win-kit--craft", "tw-accent--blue", "tw-neutral--gray", "tw-dark"]);
		expect(CraftThemeClasses({ ...DefaultCraftTheme, Accent: "rose", Dark: false })).toEqual(["win-kit--craft", "tw-accent--rose", "tw-neutral--gray", "cf-brand--palette"]);
	});

	it("tells what is inside a provider its kit and whether it is dark; outside one, Classic and light", () => {
		let seen: KitContext | null = null;
		const Probe = defineComponent({ setup: () => { seen = UseKit(); return () => null; } });
		mount(Probe);
		expect({ ...seen! }).toEqual({ Kit: EWinKit.Classic, Dark: false });

		const kit = ref(EWinKit.Quasar);
		const wrapper = mount({ render: () => h(WinThemeProvider, { theme: EWinTheme.XpBlue, kit: kit.value }, () => h(Probe)) });
		expect(wrapper.get(".win-root").classes()).toEqual(expect.arrayContaining(["win-kit--bootstrap", "tw-accent--blue"]));
		expect(wrapper.get(".win-root").classes()).not.toContain("win-kit--tailwind");
		expect(seen!.Kit).toBe(EWinKit.Quasar);
		const bootstrap = mount({ render: () => h(WinThemeProvider, { theme: EWinTheme.XpBlue, kit: EWinKit.Bootstrap }, () => h(Probe)) });
		expect(bootstrap.get(".win-root").classes()).toContain("win-kit--bootstrap");
		expect(seen!.Dark).toBe(false);
		bootstrap.unmount();
		const babylon = mount({ render: () => h(WinThemeProvider, { theme: EWinTheme.XpBlue, kit: EWinKit.Babylon }, () => h(Probe)) });
		expect(babylon.get(".win-root").classes()).toEqual(expect.arrayContaining(["win-kit--babylon", "tw-dark"]));
		expect(seen!.Dark).toBe(true);
		babylon.unmount();
		const craft = mount({ render: () => h(WinThemeProvider, { theme: EWinTheme.XpBlue, kit: EWinKit.Craft }, () => h(Probe)) });
		expect(craft.get(".win-root").classes()).toEqual(expect.arrayContaining(["win-kit--craft", "tw-dark"]));
		expect(seen!.Dark).toBe(true);
		craft.unmount();
		const dark = mount({ render: () => h(WinThemeProvider, { theme: EWinTheme.XpBlue, kit: EWinKit.Tailwind, tailwind: { Accent: "rose", Neutral: "stone", Dark: true, Radius: "lg" } }, () => h(Probe)) });
		expect(seen!.Dark).toBe(true);
		expect(dark.get(".win-root").classes()).toContain("tw-accent--rose");
		dark.unmount();
		wrapper.unmount();
	});

	it("dresses Quasar's pop-ups in the theme shown last, and the one before when it goes", async () => {
		const host = PortalHost();
		expect(PortalHost()).toBe(host);
		const portals = ref(true);
		const classic = mount({ render: () => h(WinThemeProvider, { theme: EWinTheme.Win98 }) });
		expect(host.className).toBe("win-root win-portals win-kit--classic win-family--classic win-theme--win98");
		const tailwind = mount({ render: () => h(WinThemeProvider, { theme: EWinTheme.Win98, kit: EWinKit.Tailwind, portals: portals.value }) });
		expect(host.classList.contains("win-kit--tailwind")).toBe(true);
		portals.value = false; // a preview inside another tool: it leaves the pop-ups alone
		await nextTick();
		expect(host.classList.contains("win-theme--win98")).toBe(true);
		tailwind.unmount();
		classic.unmount();
		expect(host.className).toBe("win-root win-portals win-kit--classic win-family--luna win-theme--xp-blue");

		// The host was taken off the page (a test, a page that cleared its body): it comes back.
		host.remove();
		const owner = {};
		ShowPortalTheme(owner, ["a"]);
		ShowPortalTheme(owner, ["b"]);
		const again = PortalHost();
		expect(again.isConnected).toBe(true);
		expect(again.className).toBe("win-root win-portals b");
		HidePortalTheme(owner);
		HidePortalTheme(owner);
		expect(again.className).toContain("win-theme--xp-blue");
		// a page that has its own #cse-portals keeps it
		again.remove();
		const own = Object.assign(document.createElement("div"), { id: "cse-portals" });
		document.body.append(own);
		expect(PortalHost()).toBe(own);
	});
});
