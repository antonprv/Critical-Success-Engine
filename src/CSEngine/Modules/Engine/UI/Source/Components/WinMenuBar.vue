<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import type { CSMenuController, FMenuItem } from "../Controls/MenuController";
import { PlacePopup, PopupZIndex } from "../Core/PopupPlacement";
import { ForwardEvents, UseControl } from "../Core/UseControl";

const props = defineProps<{ controller: CSMenuController; }>();
const emit = defineEmits<{ "open-change": [path: readonly string[]]; invoke: [item: FMenuItem]; "check-change": [item: FMenuItem, checked: boolean]; }>();

const c = UseControl(props.controller);
ForwardEvents(c.Events, emit, ["open-change", "invoke", "check-change"]);
defineExpose({ controller: c });

const root = ref<HTMLElement>();
const tops = ref<HTMLElement[]>([]);
const menuLevels = ref<(HTMLElement | null)[]>([]);
const itemAnchors = new Map<string, HTMLElement>();
const levelStyles = ref<Record<number, Record<string, string>>>({});

/** "&File" -> "", "F", "ile": the mnemonic is drawn underlined. */
function LabelParts(label: string): { Before: string; Key: string; After: string; } {
	const index = label.indexOf("&");
	if (index < 0) return { Before: label, Key: "", After: "" };
	return { Before: label.slice(0, index), Key: label[index + 1]!, After: label.slice(index + 2) };
}

function ItemAnchorKey(level: number, id: string): string { return `${level}:${id}`; }

function SetItemAnchor(level: number, id: string, element: Element | null): void {
	const key = ItemAnchorKey(level, id);
	if (element) itemAnchors.set(key, element as HTMLElement);
	else itemAnchors.delete(key);
}

/** The open menus, from the drop-down of the menu bar item to the deepest submenu. */
const levels = computed(() => c.OpenPath.map((id) => c.Find(id)!.Items!));

function Viewport(): { Width: number; Height: number; } {
	return { Width: window.innerWidth, Height: window.innerHeight };
}

/** Submenu to the right of its parent row, or to the left when it would leave the viewport. */
function PlaceSubmenuLevel(anchor: DOMRect, width: number, height: number, margin = 4): { Left: number; Top: number; } {
	let left = anchor.right;
	if (left + width > Viewport().Width - margin) left = anchor.left - width;
	left = Math.max(margin, Math.min(left, Viewport().Width - width - margin));
	let top = anchor.top;
	if (top + height > Viewport().Height - margin) top = Math.max(margin, Viewport().Height - height - margin);
	top = Math.max(margin, top);
	return { Left: left, Top: top };
}

async function UpdateLevelStyles(): Promise<void> {
	await nextTick();
	await nextTick();
	const viewport = Viewport();
	const styles: Record<number, Record<string, string>> = {};
	const zIndex = String(PopupZIndex);
	for (let level = 0; level < levels.value.length; level++) {
		const menu = menuLevels.value[level];
		if (!menu) continue;
		const { height, width } = menu.getBoundingClientRect();
		if (level === 0) {
			const button = tops.value[c.Items.findIndex((item) => item.Id === c.OpenPath[0])];
			if (!button) continue;
			const anchor = button.getBoundingClientRect();
			const place = PlacePopup(
				{ Left: anchor.left, Top: anchor.top, Bottom: anchor.bottom, Width: anchor.width },
				height,
				viewport,
			);
			styles[level] = {
				position: "fixed",
				left: `${place.Left}px`,
				top: `${place.Top}px`,
				minWidth: `${place.MinWidth}px`,
				maxHeight: `${place.MaxHeight}px`,
				overflowY: height > place.MaxHeight ? "auto" : "visible",
				zIndex,
			};
		} else {
			const parentId = c.OpenPath[level]!;
			const parent = itemAnchors.get(ItemAnchorKey(level - 1, parentId)) ?? menuLevels.value[level - 1]!;
			const place = PlaceSubmenuLevel(parent.getBoundingClientRect(), width, height);
			styles[level] = {
				position: "fixed",
				left: `${place.Left}px`,
				top: `${place.Top}px`,
				zIndex,
			};
		}
	}
	levelStyles.value = styles;
}

watch(() => [...c.OpenPath], () => { void UpdateLevelStyles(); }, { flush: "post" });
onMounted(() => { void UpdateLevelStyles(); });

function OnTopClick(id: string): void {
	if (c.OpenPath[0] === id) c.Close();
	else c.Open(id);
}

/** While a menu is open, pointing at another menu bar item opens that one instead (no click needed). */
function OnTopEnter(id: string): void {
	if (c.OpenPath.length > 0) c.Open(id);
}

function OnItemEnter(item: FMenuItem, level: number): void {
	c.PointAt(item, level);
}

const OnWindowPointerDown = (event: Event): void => {
	if (c.OpenPath.length > 0 && !root.value!.contains(event.target as Node)) c.Close();
};
onMounted(() => window.addEventListener("pointerdown", OnWindowPointerDown, true));
onUnmounted(() => window.removeEventListener("pointerdown", OnWindowPointerDown, true));
</script>

<template>
	<div ref="root" role="menubar" class="win-menubar" tabindex="0" @keydown="c.KeyDown($event.code, { Alt: $event.altKey })">
		<button
			v-for="item in c.Items"
			:key="item.Id"
			ref="tops"
			type="button"
			class="win-menubar__item"
			:class="{ 'win-menubar__item--open': c.OpenPath[0] === item.Id }"
			@click="OnTopClick(item.Id)"
			@pointerenter="OnTopEnter(item.Id)"
		>{{ LabelParts(item.Label).Before }}<u>{{ LabelParts(item.Label).Key }}</u>{{ LabelParts(item.Label).After }}</button>

		<Transition name="win-flyout">
		<div v-if="levels.length > 0" class="win-menu__levels">
			<ul
				v-for="(items, level) in levels"
				:key="c.OpenPath[level]"
				ref="menuLevels"
				role="menu"
				class="win-menu"
				:style="levelStyles[level]"
			>
				<template v-for="item in items" :key="item.Id">
					<li v-if="item.Separator" role="separator" class="win-menu__separator" />
					<li
						v-else
						:ref="(element) => SetItemAnchor(level, item.Id, element as Element | null)"
						:role="item.Checkable ? 'menuitemcheckbox' : 'menuitem'"
						class="win-menu__item"
						:class="{
							'win-menu__item--highlighted': item.Id === c.HighlightedId,
							'win-menu__item--submenu': item.Items,
							'win-menu__item--disabled': item.Disabled,
						}"
						:aria-checked="item.Checkable ? Boolean(item.Checked) : undefined"
						:aria-disabled="item.Disabled ? 'true' : undefined"
						@click="c.Invoke(item.Id, level)"
						@pointerenter="OnItemEnter(item, level)"
					>
						<span class="win-menu__label"><span v-if="item.Checkable && item.Checked" class="win-menu__check" aria-hidden="true">✓</span>{{ LabelParts(item.Label).Before }}<u>{{ LabelParts(item.Label).Key }}</u>{{ LabelParts(item.Label).After }}</span>
						<span class="win-menu__shortcut">{{ item.Shortcut ?? "" }}</span>
						<span v-if="item.Items" class="win-menu__submenu-arrow" aria-hidden="true" />
					</li>
				</template>
			</ul>
		</div>
		</Transition>
	</div>
</template>
