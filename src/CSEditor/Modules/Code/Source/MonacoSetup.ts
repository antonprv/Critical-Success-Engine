// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import CssWorker from "monaco-editor/language/css/css.worker?worker";
import HtmlWorker from "monaco-editor/language/html/html.worker?worker";
import JsonWorker from "monaco-editor/language/json/json.worker?worker";
import TypeScriptWorker from "monaco-editor/language/typescript/ts.worker?worker";

/**
 * Monaco for the editor shell. The designer's copy also loads the engine's generated type libs.
 * This one is the shell's own editor; project files are attached when a project is open.
 */
const Workers: Record<string, new () => Worker> = {
	typescript: TypeScriptWorker, javascript: TypeScriptWorker,
	json: JsonWorker,
	css: CssWorker, scss: CssWorker, less: CssWorker,
	html: HtmlWorker, handlebars: HtmlWorker, razor: HtmlWorker,
};

let ready = false;

declare global {
	interface Window {
		MonacoEnvironment?: { getWorker(workerId: string, label: string): Worker; };
	}
}

function Prepare(): void {
	if (ready) return;
	ready = true;
	self.MonacoEnvironment = { getWorker: (_workerId: string, label: string) => new (Workers[label] ?? EditorWorker)() };
}

/** Puts an empty TypeScript buffer in `element`. The caller disposes it. */
export function MountCode(element: HTMLElement, dark: boolean): { SetDark(dark: boolean): void; Dispose(): void; } {
	Prepare();
	const editor = monaco.editor.create(element, {
		value: "",
		language: "typescript",
		theme: dark ? "vs-dark" : "vs",
		automaticLayout: true,
		minimap: { enabled: false },
		fontSize: 13,
	});
	return {
		SetDark: (next) => monaco.editor.setTheme(next ? "vs-dark" : "vs"),
		Dispose: () => editor.dispose(),
	};
}
