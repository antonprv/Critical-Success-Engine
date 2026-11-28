// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

export type FContentFactoryKind =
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
	| "map"
	| "folder";

export interface FContentDraftFile {
	Path: string;
	Text: string;
	Root: "source" | "content";
	/** JS stays a draft until a build adapter exists. It is not written. */
	Unsupported?: boolean;
}

export const SourceMenu: [FContentFactoryKind, string][] = [
	["folder", "New folder"],
	["contract", "New contract"],
	["csharp-script", "New C# script"],
	["csharp-component", "New C# component"],
	["ts-script", "New TS script"],
	["ts-component", "New TS component"],
	["js-script", "JS script"],
	["js-component", "JS component"],
	["cstables", "New CSTables"],
	["data-asset", "New data asset"],
];

export const ContentMenu: [FContentFactoryKind, string][] = [
	["folder", "New folder"],
	["cstables", "New CSTables"],
	["data-asset", "New data asset"],
	["ui-document", "New UI document"],
	["map", "New map"],
];

const SourceOnly = new Set<FContentFactoryKind>([
	"contract", "csharp-script", "csharp-component", "ts-script", "ts-component", "js-script", "js-component",
]);

/** A template placed inside the selected folder. Module assets wait for a real schema. */
export function CreateDraft(kind: string, name: string, folder: string): FContentDraftFile | { Error: string } {
	const parent = folder.replaceAll("\\", "/");
	if (!parent.endsWith("/") || parent.startsWith("/") || parent.includes("..")) return { Error: "That path is not allowed." };
	if (parent.startsWith("Library/")) return { Error: "A library is read-only. Copy the item into the project first." };
	const root = parent.startsWith("Source/") ? "source" : parent.startsWith("Content/") ? "content" : "";
	if (!root) return { Error: "That path is not in Source or Content." };
	if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) return { Error: "Use a name that starts with a letter." };
	if (kind === "animation" || kind === "world" || kind === "audio" || kind === "vfx" || kind === "settings") {
		return { Error: "That item needs a module schema before it can be created." };
	}
	if (!IsKind(kind)) return { Error: "That item type is not available." };
	if (kind === "js-script" || kind === "js-component") {
		return { Error: "JS is not supported until a build adapter exists." };
	}
	if (root === "content" && SourceOnly.has(kind)) return { Error: "Create that item under Source." };
	if (root === "source" && (kind === "ui-document" || kind === "map")) return { Error: "Create that item under Content." };
	const file = FileFor(kind, name, parent);
	return { Path: file.Path, Text: file.Text, Root: root };
}

function IsKind(kind: string): kind is FContentFactoryKind {
	return [
		"contract", "csharp-script", "csharp-component", "ts-script", "ts-component",
		"js-script", "js-component", "cstables", "data-asset", "ui-document", "map", "folder",
	].includes(kind);
}

function FileFor(kind: FContentFactoryKind, name: string, folder: string): { Path: string; Text: string } {
	if (kind === "folder") return { Path: `${folder}${name}/`, Text: "" };
	if (kind === "contract") return { Path: `${folder}${name}.contract`, Text: Contract(name) };
	if (kind === "csharp-script") return { Path: `${folder}${name}.cs`, Text: CSharp(name, false) };
	if (kind === "csharp-component") return { Path: `${folder}${name}.cs`, Text: CSharp(name, true) };
	if (kind === "ts-script") return { Path: `${folder}${name}.ts`, Text: TypeScript(name, false) };
	if (kind === "ts-component") return { Path: `${folder}${name}.ts`, Text: TypeScript(name, true) };
	if (kind === "cstables") return { Path: `${folder}${name}.cstables`, Text: `${name} = ${name}\n` };
	if (kind === "data-asset") return { Path: `${folder}${name}.csedata`, Text: DataAsset(name) };
	if (kind === "map") return {
		Path: `${folder}${name}.csemap`,
		Text: JSON.stringify({
			version: 1, id: `${folder}${name}`, name, description: "",
			coordinateVersion: 2, entities: [],
		}, null, 2) + "\n",
	};
	return { Path: `${folder}${name}.ui.json`, Text: UiDocument(name) };
}

function Contract(name: string): string {
	return `namespace TemplateProject;\n\ncontract I${name} {\n    Ready(): int;\n}\n`;
}

function CSharp(name: string, component: boolean): string {
	const base = component ? " : Component" : "";
	return `using CSEngine;\n\nnamespace TemplateProject;\n\npublic sealed class ${name}${base}\n{\n    public int Value = 0;\n}\n`;
}

function TypeScript(name: string, component: boolean): string {
	if (!component) return `export function ${name}(): number {\n  return 0;\n}\n`;
	return `import { Component } from "@cse/core/Engine/Core/Component";\n\nexport class ${name} extends Component {\n}\n`;
}

function DataAsset(name: string): string {
	return `{\n  "FileVersion": 1,\n  "Type": "${name}",\n  "Values": {}\n}\n`;
}

function UiDocument(name: string): string {
	return `{\n  "Format": 1,\n  "Name": "${name}",\n  "Script": "",\n  "Root": {\n    "Name": "Root",\n    "Type": "canvas",\n    "X": 0,\n    "Y": 0,\n    "Width": 800,\n    "Height": 500,\n    "Props": {},\n    "Children": []\n  }\n}\n`;
}

/** @deprecated Use FContentFactoryKind. */
export type { FContentFactoryKind as FactoryKind };

/** @deprecated Use FContentDraftFile. */
export type { FContentDraftFile as DraftFile };
