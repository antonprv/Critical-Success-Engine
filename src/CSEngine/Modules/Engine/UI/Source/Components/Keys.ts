// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { ComputedRef, InjectionKey } from "vue";
import type { FPanelMetrics } from "../Controls/ProfilerControllers";
import type { FArea } from "../Controls/WindowController";
import type { CSWindowManager } from "../Controls/WindowManager";

/** Provided by WinDesktop: the size windows maximize to. */
export const DesktopAreaKey: InjectionKey<() => FArea> = Symbol("win-desktop-area");

/** Provided by WinDesktop: stacking, activation, the taskbar. */
export const WindowManagerKey: InjectionKey<CSWindowManager> = Symbol("win-window-manager");

/** Provided by WinWindow: preview density and size slider for panel content. */
export const WindowChromeKey: InjectionKey<ComputedRef<FPanelMetrics>> = Symbol("win-window-chrome");
