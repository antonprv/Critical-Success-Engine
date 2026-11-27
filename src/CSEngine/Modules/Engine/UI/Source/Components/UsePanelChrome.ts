// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { computed, inject, type ComputedRef } from "vue";
import { PanelRowMetrics, type FPanelMetrics } from "../Controls/ProfilerControllers";
import { WindowChromeKey } from "./Keys";

/** Profiler panels read the hosting window's preview and size slider (defaults when not docked in one). */
export function UsePanelChrome(): ComputedRef<FPanelMetrics> {
	const fromWindow = inject(WindowChromeKey, null);
	return computed(() => fromWindow?.value ?? PanelRowMetrics("medium", 50));
}
