// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { h, type VNode } from "vue";
import type { FLiveInspectorValue } from "./EditorLiveInspector";

export function RenderInspectorLiveValue(value: FLiveInspectorValue, label: string): VNode {
	if (value === null || typeof value !== "object") return h("output", { "aria-label": label }, String(value));
	const entries = Object.entries(value);
	return h("details", { open: true, "aria-label": label }, [
		h("summary", Array.isArray(value) ? `Items (${entries.length})` : `Keys (${entries.length})`),
		h("dl", entries.flatMap(([key, item]) => [
			h("dt", { key: `term:${key}` }, key),
			h("dd", { key: `value:${key}` }, [RenderInspectorLiveValue(item, `${label}.${key}`)]),
		])),
	]);
}
