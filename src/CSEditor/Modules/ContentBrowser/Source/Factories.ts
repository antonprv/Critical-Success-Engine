// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { BrowserRoot } from "./Providers";

export type FactoryKind =
	| "contract"
	| "csharp-script"
	| "csharp-component"
	| "ts-script"
	| "ts-component"
	| "js-script"
	| "js-component"
	| "cstables"
	| "data-asset"
	| "ui-document"
	| "folder"
	| "animation"
	| "world"
	| "audio"
	| "vfx"
	| "settings";

export interface DraftFile {
	Path: string;
	Text: string;
	Root: "source" | "content";
}

const SourceKinds = new Set<FactoryKind>([
	"contract", "csharp-script", "csharp-component", "ts-script", "ts-component",
	"js-script", "js-component", "cstables", "data-asset", "folder",
]);

const ContentKinds = new Set<FactoryKind>([
	"cstables", "data-asset", "ui-document", "folder", "animation", "world", "audio", "vfx", "settings",
]);

/** Writes one real template. A library root is refused. This is not an importer. */
export function CreateDraft(kind: string, name: string, root: BrowserRoot): DraftFile | { Error: string } {
	if (root === "library") return { Error: "A library is read-only. Copy the item into the project first." };
	if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) return { Error: "Use a name that starts with a letter." };
	if (!SourceKinds.has(kind as FactoryKind) && !ContentKinds.has(kind as FactoryKind)) return { Error: "That item type is not available." };
	if (root === "source" && !SourceKinds.has(kind as FactoryKind)) return { Error: "Create that item under Content." };
	if (root === "content" && !ContentKinds.has(kind as FactoryKind)) return { Error: "Create that item under Source." };
	const file = FileFor(kind as FactoryKind, name, root);
	return { Path: file.Path, Text: file.Text, Root: root };
}

function FileFor(kind: FactoryKind, name: string, root: "source" | "content"): { Path: string; Text: string } {
	const prefix = root === "source" ? "Source" : "Content";
	if (kind === "folder") return { Path: `${prefix}/${name}/`, Text: "" };
	if (kind === "contract") return { Path: `Source/Contracts/${name}.contract`, Text: Contract(name) };
	if (kind === "csharp-script") return { Path: `Source/Scripts/${name}.cs`, Text: CSharp(name, false) };
	if (kind === "csharp-component") return { Path: `Source/Scripts/${name}.cs`, Text: CSharp(name, true) };
	if (kind === "ts-script") return { Path: `Source/Scripts/${name}.ts`, Text: TypeScript(name, false) };
	if (kind === "ts-component") return { Path: `Source/Scripts/${name}.ts`, Text: TypeScript(name, true) };
	if (kind === "js-script") return { Path: `Source/Scripts/${name}.js`, Text: JavaScript(name, false) };
	if (kind === "js-component") return { Path: `Source/Scripts/${name}.js`, Text: JavaScript(name, true) };
	if (kind === "cstables") return { Path: `${prefix}/Resources/${name}.cstables`, Text: `${name} = ${name}\n` };
	if (kind === "data-asset") return { Path: `${prefix}/Data/${name}.csedata`, Text: DataAsset(name) };
	if (kind === "ui-document") return { Path: `Content/UI/${name}.ui.json`, Text: UiDocument(name) };
	return { Path: `Content/${FolderName(kind)}/${name}.json`, Text: ModuleAsset(kind, name) };
}

function FolderName(kind: FactoryKind): string {
	if (kind === "animation") return "Animation";
	if (kind === "world") return "Worlds";
	if (kind === "audio") return "Audio";
	if (kind === "vfx") return "VFX";
	return "Settings";
}

function Contract(name: string): string {
	return `namespace TemplateProject;\n\ncontract I${name} {\n    Ready(): int;\n}\n`;
}

function CSharp(name: string, component: boolean): string {
	const base = component ? " : Component" : "";
	return `class ${name}${base} {\n    public int Value = 0;\n}\n`;
}

function TypeScript(name: string, component: boolean): string {
	const base = component ? " extends Component" : "";
	return `class ${name}${base} {\n  Value = 0\n}\n`;
}

function JavaScript(name: string, component: boolean): string {
	const note = component
		? "// A JS component needs the project build adapter before the game loads it.\n"
		: "";
	return `${note}class ${name}${component ? " extends Component" : ""} {\n  constructor() { this.Value = 0; }\n}\n`;
}

function DataAsset(name: string): string {
	return `{\n  "FileVersion": 1,\n  "Type": "${name}",\n  "Values": {}\n}\n`;
}

function UiDocument(name: string): string {
	return `{\n  "Format": 1,\n  "Name": "${name}",\n  "Script": "",\n  "Root": {\n    "Name": "Root",\n    "Type": "canvas",\n    "X": 0,\n    "Y": 0,\n    "Width": 800,\n    "Height": 500,\n    "Props": {},\n    "Children": []\n  }\n}\n`;
}

/** An empty authoring file. It is not a converted or imported asset. */
function ModuleAsset(kind: FactoryKind, name: string): string {
	return `{\n  "FileVersion": 1,\n  "Kind": "${kind}",\n  "Name": "${name}"\n}\n`;
}
