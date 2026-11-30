// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { h, nextTick, onBeforeUnmount, ref, Teleport } from "vue";

import type { EEntityPreset } from "../../../Modules/SceneEdit/Source/EntityPresets";
import { UseEntityPresetMenu } from "./EntityPresetMenu";

export type FEditorSceneCommand = "create" | `preset:${EEntityPreset}` | "focus" | "frame-all" | "duplicate" | "copy" | "cut" | "paste" | "delete" | "unparent";

export function UseSceneContextMenu(run: (command: FEditorSceneCommand) => void) {
	const menu = ref<{ x: number; y: number; entity: boolean; paste: boolean; unparent: boolean; }>();
	const popup = ref<HTMLElement>();
	let trigger: HTMLElement | undefined;
	const dismiss = (restore = false): void => {
		if (!menu.value) return;
		menu.value = undefined;
		document.removeEventListener("pointerdown", outside, true);
		if (restore) trigger?.focus();
	};
	const presets = UseEntityPresetMenu(() => popup.value, (preset) => { dismiss(true); run(`preset:${preset}`); });
	const outside = (event: PointerEvent): void => {
		if (!popup.value?.contains(event.target as Node)) dismiss();
	};
	onBeforeUnmount(() => dismiss());
	return {
		Open(event: MouseEvent | KeyboardEvent, entity: boolean, paste: boolean, unparent = false, add = false): void {
			event.preventDefault();
			event.stopPropagation();
			if (add) presets.OpenAdd();
			else presets.Reset();
			const target = add ? event.currentTarget : event.target;
			trigger = target instanceof HTMLElement ? target : undefined;
			const bounds = trigger?.getBoundingClientRect();
			menu.value = {
				x: !add && event instanceof MouseEvent ? event.clientX : bounds?.left ?? 0,
				y: !add && event instanceof MouseEvent ? event.clientY : bounds?.bottom ?? 0,
				entity, paste, unparent,
			};
			document.addEventListener("pointerdown", outside, true);
			void nextTick(() => {
				const node = popup.value;
				if (!node || !menu.value) return;
				node.style.left = `${Math.max(0, Math.min(menu.value.x, window.innerWidth - node.offsetWidth))}px`;
				node.style.top = `${Math.max(0, Math.min(menu.value.y, window.innerHeight - node.offsetHeight))}px`;
				node.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
			});
		},
		Render() {
			const state = menu.value;
			if (!state) return null;
			const items: [FEditorSceneCommand, string, boolean?][] = state.entity
				? [["focus", "Focus"], ["duplicate", "Clone"], ["copy", "Copy"], ["cut", "Cut"], ["paste", "Paste", !state.paste], ["delete", "Remove"]]
				: [["paste", "Paste", !state.paste], ["frame-all", "Frame All"]];
			if (state.unparent) items.splice(1, 0, ["unparent", "Move to scene root"]);
			return h(Teleport, { to: ".win-root" }, [h("div", {
				ref: popup, class: "win-menu editor-scene-menu", role: "menu", "aria-label": "Scene commands",
				onKeydown: (event: KeyboardEvent) => {
					if (event.key === "Escape") { event.stopPropagation(); if (!presets.Back()) dismiss(true); return; }
					if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
					event.preventDefault();
					const menuElement = event.currentTarget as HTMLDivElement;
					const buttons = [...menuElement.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
					const step = event.key === "ArrowDown" ? 1 : -1;
					buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + step + buttons.length) % buttons.length]?.focus();
				},
			}, [...(!state.entity || presets.Page.value ? presets.Render() : []), ...(!presets.Page.value ? items.map(([command, label, disabled]) => h("button", {
				type: "button", role: "menuitem", class: "win-menu__item", disabled,
				onClick: () => { dismiss(true); run(command); },
			}, label)) : [])])]);
		},
	};
}

/** @deprecated Use FEditorSceneCommand. */
export type { FEditorSceneCommand as SceneCommand };
