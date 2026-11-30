import { h, nextTick, ref, type VNode } from "vue";
import { MapMeshPresets } from "../../../../CSEngine/Core/Source/Engine/Components/MapMeshSelection";
import { PhysicsPresetBodies, type EEntityPreset } from "../../../Modules/SceneEdit/Source/EntityPresets";
import { EntityActionLabel } from "../Source/SceneActionLabels";

export function UseEntityPresetMenu(container: () => HTMLElement | undefined, create: (preset: EEntityPreset) => void) {
	const page = ref<"" | "Add" | "Physics" | "Character" | "Camera">("");
	const show = (next: typeof page.value, focus = true): void => {
		page.value = next;
		if (focus) void nextTick(() => {
			const menu = container();
			if (!menu) return;
			const top = menu.getBoundingClientRect().top;
			menu.style.top = `${Math.max(0, Math.min(top, window.innerHeight - menu.offsetHeight))}px`;
			menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
		});
	};
	const item = (label: string, onClick: () => void, opensPage = false): VNode => h("button", {
		type: "button", role: "menuitem", class: "win-menu__item", onClick,
	}, [label, opensPage ? h("span", { "aria-hidden": "true" }, " ›") : null]);
	return {
		Page: page,
		Reset: () => show("", false),
		OpenAdd: () => show("Add", false),
		Back(): boolean {
			if (!page.value) return false;
			show(page.value === "Add" ? "" : "Add");
			return true;
		},
		Render(): VNode[] {
			switch (page.value) {
				case "Add": return [item("Empty", () => create("empty")),
					item(/^ru(?:-|$)/i.test(navigator.language) ? "Группа (без Transform)" : "Group (no Transform)", () => create("group")),
					...(["Physics", "Character", "Camera"] as const).map((name) => item(name, () => show(name), true)), item("Back", () => show(""))];
				case "Physics": return PhysicsPresetBodies.flatMap((body) =>
					MapMeshPresets.map((shape) => item(`${body} ${shape}`, () => create(`${body} ${shape}`)))).concat(item("Back", () => show("Add")));
				case "Character": return [item("Capsule", () => create("character")), item("Back", () => show("Add"))];
				case "Camera": return [item("StandardCamera", () => create("camera")), item("Back", () => show("Add"))];
				default: return [item(EntityActionLabel(), () => show("Add"), true)];
			}
		},
	};
}
