// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { Component, Directive } from "vue";
import type { FJsonValue } from "../Documents/Json";

/** A Quasar component as the runtime knows it (QuasarTable.generated.ts). */
export interface FQuasarComponentRow {
	/** Quasar's name: "QBtn". */
	Name: string;
	/** The widget type in layout files: "q-btn". */
	Type: string;
	/** The palette group. */
	Group: string;
	/** Width and height when dropped from the palette. */
	Size: [number, number];
	/** Has a model-value (v-model): the widget's value. */
	Model: boolean;
	/** Its slots: child widgets go into one of them (the default one unless they name another). */
	Slots: string[];
	/** Every event it emits: each one is an event of the widget's controller. */
	Events: string[];
	/** Props it starts with when dropped from the palette. */
	Starter: Record<string, FJsonValue>;
	/** Text its default slot shows while it holds no widgets. */
	Text?: string;
	/** Widgets it starts with when dropped from the palette. */
	Children?: FChildTemplate[];
	/** The component itself, in its own chunk. */
	Load: () => Promise<{ default: Component; }>;
}

/** A widget a container starts with (a tab of a tab bar): its type, props, text, slot and own children. */
export interface FChildTemplate {
	Type: string;
	Props?: Record<string, FJsonValue>;
	Content?: string;
	Slot?: string;
	Children?: FChildTemplate[];
}

export interface FQuasarDirectiveRow {
	/** "Ripple". */
	Name: string;
	/** "v-ripple". */
	Attr: string;
	Load: () => Promise<{ default: Directive; }>;
}

/** The kinds of Quasar props a layout file can hold (QuasarCatalog.generated.json). */
export type FQuasarPropKind = "text" | "number" | "boolean" | "choice" | "json" | "rules";

export interface FQuasarPropInfo {
	/** Quasar's name: "icon-right". */
	Key: string;
	Kind: FQuasarPropKind;
	/** Quasar's own category of the prop (style, content, behavior, model...): the inspector's sections. */
	Category: string;
	Description: string;
	Default?: FJsonValue;
	Choices?: string[];
	Examples?: string[];
	Required?: boolean;
}

/** What the designer knows about a component (its palette entry, inspector and code). */
export interface FQuasarComponentInfo {
	Name: string;
	Type: string;
	Group: string;
	Docs: string;
	Module: string;
	Size: [number, number];
	Model: boolean;
	Props: FQuasarPropInfo[];
	/** Props JSON can't hold (elements, functions): set from scripts. */
	Unsupported: string[];
	Starter: Record<string, FJsonValue>;
	Text?: string;
	Children?: FChildTemplate[];
	Slots: string[];
	Events: string[];
	Methods: string[];
}

export interface FQuasarDirectiveInfo {
	Name: string;
	Attr: string;
	Docs: string;
	Module: string;
	/** The types its value may have. */
	Value: string[];
	Description: string;
	Arg: string | null;
	Modifiers: string[];
}

export interface FQuasarPluginInfo {
	Name: string;
	Docs: string;
	/** null: not installable (Brand is a set of CSS variables). */
	Module: string | null;
	Injection: string | null;
	Methods: string[];
}

/** One of Quasar's language packs (quasar/lang): its texts and plural rules, by Quasar. */
export interface FQuasarLanguagePack {
	isoName: string;
	nativeName: string;
	rtl?: boolean;
	[key: string]: unknown;
}

export interface FQuasarCatalog {
	Version: string;
	/** Quasar's language packs: "en-US", "ru", "zh-CN"... */
	Languages: string[];
	Components: FQuasarComponentInfo[];
	Directives: FQuasarDirectiveInfo[];
	Plugins: FQuasarPluginInfo[];
}

/** @deprecated Use FQuasarComponentRow. */
export type { FQuasarComponentRow as QuasarComponentRow };

/** @deprecated Use FChildTemplate. */
export type { FChildTemplate as ChildTemplate };

/** @deprecated Use FQuasarDirectiveRow. */
export type { FQuasarDirectiveRow as QuasarDirectiveRow };

/** @deprecated Use FQuasarPropKind. */
export type { FQuasarPropKind as QuasarPropKind };

/** @deprecated Use FQuasarPropInfo. */
export type { FQuasarPropInfo as QuasarPropInfo };

/** @deprecated Use FQuasarComponentInfo. */
export type { FQuasarComponentInfo as QuasarComponentInfo };

/** @deprecated Use FQuasarDirectiveInfo. */
export type { FQuasarDirectiveInfo as QuasarDirectiveInfo };

/** @deprecated Use FQuasarPluginInfo. */
export type { FQuasarPluginInfo as QuasarPluginInfo };

/** @deprecated Use FQuasarLanguagePack. */
export type { FQuasarLanguagePack as QuasarLanguagePack };

/** @deprecated Use FQuasarCatalog. */
export type { FQuasarCatalog as QuasarCatalog };
