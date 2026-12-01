// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import * as Vue from "vue";
import { defineComponent, getCurrentInstance, h, ref, Suspense, type Component } from "vue";
import { UseControl } from "../Core/UseControl";
import { CSEventHub } from "../Core/EventHub";
import { EnsureQuasar } from "../Quasar/QuasarRuntime";
import { BuiltInWidgets, IsValidProp, KindCheck, EPropKind, type FPropDefinition, type FPropValue, type CSWidgetRegistry } from "./Widgets";
import { IsJson } from "./Json";
import type { FComponentBundle } from "./ComponentBundle";
export type { FComponentBundle, ComponentBundle } from "./ComponentBundle";

type FProjectUiPropMetadata = { label?: string; kind?: EPropKind; choices?: string[]; };
type IProjectVueComponent = Component & { ui?: { name: string; category: string; size?: [number, number]; }; props?: Record<string, { type?: unknown; default?: unknown; ui?: string | FProjectUiPropMetadata | boolean; }>; emits?: string[] | Record<string, unknown>; };
export class CSProjectComponentController {
	public readonly Events = new CSEventHub<Record<string, unknown[]>>();
	public constructor(public readonly Properties: Record<string, FPropValue>) {}
	public SetProp(key: string, value: FPropValue): void {
		if (!IsJson(value)) throw new Error("A component property must be JSON");
		this.Properties[key] = value;
	}
	public SetValue(value: FPropValue): void { this.SetProp("modelValue", value); }
}

/** Explicit prop annotations keep implementation-only props out of the inspector. */
function Properties(component: IProjectVueComponent): FPropDefinition[] {
	return Object.entries(component.props ?? {}).flatMap(([key, prop]) => {
		if (!prop.ui) return [];
		const ui = typeof prop.ui === "object" ? prop.ui : {};
		if (ui.choices && (!Array.isArray(ui.choices) || !ui.choices.length || ui.choices.some((choice) => typeof choice !== "string"))) throw new Error(`${key}: choices must be a nonempty list of strings`);
		const kind = ui.kind ?? (ui.choices ? EPropKind.Choice : prop.type === Number ? EPropKind.Number : prop.type === Boolean ? EPropKind.Boolean : prop.type === String ? EPropKind.Text : EPropKind.Json);
		const fallback = kind === EPropKind.Number ? 0 : kind === EPropKind.Boolean ? false : kind === EPropKind.Text ? "" : kind === EPropKind.Choice ? ui.choices![0] : null;
		const value = typeof prop.default === "function" ? (prop.default as () => unknown)() : prop.default ?? fallback;
		if (!IsJson(value)) throw new Error(`${key}: an inspector property must have a JSON default`);
		const definition: FPropDefinition = { Key: key, Label: typeof prop.ui === "string" ? prop.ui : ui.label ?? key, Kind: kind, Default: value, ...(ui.choices ? { Choices: ui.choices } : {}) };
		if (!(kind in KindCheck) || !IsValidProp(definition, value)) throw new Error(`${key}: invalid inspector property metadata`);
		return [definition];
	});
}

export function RegisterProjectComponent(widgets: CSWidgetRegistry, path: string, component: IProjectVueComponent, quasar = false): void {
	const ui = component.ui;
	if (!ui) return;
	if (typeof ui.name !== "string" || !ui.name.trim() || typeof ui.category !== "string" || !ui.category.trim()) throw new Error(`${path}: ui.name and ui.category are required`);
	const size = ui.size ?? [160, 48];
	if (size.length !== 2 || size.some((n) => !Number.isFinite(n) || n <= 0)) throw new Error(`${path}: ui.size must contain two positive numbers`);
	const events = [...(Array.isArray(component.emits) ? component.emits : Object.keys(component.emits ?? {}))];
	if ((component.props?.["modelValue"] || component.props?.["model-value"]) && !events.includes("change")) events.push("change");
	const view = defineComponent({
		props: ["node", "controller", "document"],
		setup: (props, { slots }) => {
			const ready = ref(!quasar);
			if (quasar) void EnsureQuasar(getCurrentInstance()!.appContext.app).then(() => { ready.value = true; });
			return () => {
				const controller = props["controller"] as CSProjectComponentController;
				const listeners = Object.fromEntries(events.map((event) => ["on" + event.charAt(0).toUpperCase() + event.slice(1), (...args: unknown[]) => {
					if ((event === "update:modelValue" || event === "update:model-value") && IsJson(args[0])) { controller.SetValue(args[0]); controller.Events.Emit("change", args[0]); }
					controller.Events.Emit(event, ...args);
				}]));
				return ready.value ? h(Suspense, null, { default: () => h(component, { ...controller.Properties, ...listeners }, slots) }) : null;
			};
		},
	});
	widgets.Register({ Type: "project:" + path.replace(/\.vue$/, ""), Label: ui.name, Group: ui.category, Size: size, Container: true, Props: Properties(component), Events: events, Component: view, CreateController: (node) => UseControl(new CSProjectComponentController({ ...node.Props })) });
}

/** Used by ordinary production imports; project components share the application's Vue runtime. */
export function ProjectWidgets(components: Record<string, unknown>, quasar = false): CSWidgetRegistry {
	const widgets = BuiltInWidgets.Extend();
	for (const [path, module] of Object.entries(components)) RegisterProjectComponent(widgets, path, (module as { default: IProjectVueComponent; }).default, quasar || (module as { Quasar?: boolean; }).Quasar === true);
	return widgets;
}

/** Executes only project-authored modules; Node and arbitrary bare package imports are not available to a renderer. */
export async function LoadComponentBundle(bundle: FComponentBundle): Promise<{ Widgets: CSWidgetRegistry; Dispose(): void; }> {
	const widgets = BuiltInWidgets.Extend();
	const cache = new Map<string, { exports: Record<string, unknown>; }>();
	const needsQuasar = Object.values(bundle.Modules).some((code) => /require\(["']quasar["']\)/.test(code));
	const quasar = needsQuasar ? await import("quasar/src/index.dev.js") : null;
	function Require(request: string, from = ""): unknown {
		if (request === "vue") return Vue;
		if (request === "quasar" && quasar) return quasar;
		if (!request.startsWith(".") && from) throw new Error(`Unsupported component dependency: ${request}`);
		const parts = (from ? from.split("/").slice(0, -1).join("/") + "/" + request : request).split("/");
		const normalized: string[] = [];
		for (const part of parts) { if (part === "..") { if (!normalized.length) throw new Error("Component import leaves UIComponents"); normalized.pop(); } else if (part && part !== ".") normalized.push(part); }
		const base = normalized.join("/");
		const path = [base, base + ".ts", base + ".js", base + ".vue", base + "/index.ts", base + "/index.js"].find((key) => key in bundle.Modules);
		if (!path) throw new Error(`Missing component module: ${request}`);
		if (cache.has(path)) return cache.get(path)!.exports;
		const module = { exports: {} };
		cache.set(path, module);
		new Function("require", "module", "exports", bundle.Modules[path]!)( (name: string) => Require(name, path), module, module.exports );
		return module.exports;
	}
	const styles: HTMLStyleElement[] = [];
	try {
		for (const path of bundle.Entries) RegisterProjectComponent(widgets, path, (Require(path) as { default: IProjectVueComponent; }).default, needsQuasar);
		for (const css of bundle.Styles) { const style = document.createElement("style"); style.textContent = css; document.head.append(style); styles.push(style); }
		return { Widgets: widgets, Dispose: () => { styles.forEach((style) => style.remove()); cache.clear(); } };
	} catch (error) { styles.forEach((style) => style.remove()); throw error; }
}

export { CSProjectComponentController as ProjectComponentController };
