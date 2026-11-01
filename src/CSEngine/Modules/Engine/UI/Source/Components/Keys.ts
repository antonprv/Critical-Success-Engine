// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { ComputedRef, InjectionKey } from "vue";
import type { PanelMetrics } from "../Controls/ProfilerControllers";
import type { Area } from "../Controls/WindowController";
import type { WindowManager } from "../Controls/WindowManager";

/** Provided by WinDesktop: the size windows maximize to. */
export const DesktopAreaKey: InjectionKey<() => Area> = Symbol("win-desktop-area");

/** Provided by WinDesktop: stacking, activation, the taskbar. */
export const WindowManagerKey: InjectionKey<WindowManager> = Symbol("win-window-manager");

/** Provided by WinWindow: preview density and size slider for panel content. */
export const WindowChromeKey: InjectionKey<ComputedRef<PanelMetrics>> = Symbol("win-window-chrome");
