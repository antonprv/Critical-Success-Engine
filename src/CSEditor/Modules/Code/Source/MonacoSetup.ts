// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import * as monaco from "monaco-editor";
import EditorWorker from "../../../../CSEngine/node_modules/monaco-editor/esm/vs/editor/editor.worker.js?worker";
import CssWorker from "../../../../CSEngine/node_modules/monaco-editor/esm/vs/language/css/css.worker.js?worker";
import HtmlWorker from "../../../../CSEngine/node_modules/monaco-editor/esm/vs/language/html/html.worker.js?worker";
import JsonWorker from "../../../../CSEngine/node_modules/monaco-editor/esm/vs/language/json/json.worker.js?worker";
import TypeScriptWorker from "../../../../CSEngine/node_modules/monaco-editor/esm/vs/language/typescript/ts.worker.js?worker";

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

export interface IEditorCodeView {
	SetDark(dark: boolean): void;
	SetText(text: string, language: string): void;
	Reveal(line: number): void;
	Dispose(): void;
}

/** Puts a buffer in `element`. The caller disposes it. */
export function MountCode(element: HTMLElement, dark: boolean, text = "", language = "typescript"): IEditorCodeView {
	Prepare();
	const editor = monaco.editor.create(element, {
		value: text,
		language,
		theme: dark ? "vs-dark" : "vs",
		automaticLayout: true,
		minimap: { enabled: false },
		fontSize: 13,
	});
	return {
		SetDark: (next) => monaco.editor.setTheme(next ? "vs-dark" : "vs"),
		SetText: (next, nextLanguage) => {
			const model = editor.getModel();
			if (model) monaco.editor.setModelLanguage(model, nextLanguage);
			editor.setValue(next);
		},
		Reveal: (line) => {
			if (line < 1) return;
			editor.revealLineInCenter(line);
			editor.setPosition({ lineNumber: line, column: 1 });
		},
		Dispose: () => editor.dispose(),
	};
}

/** @deprecated Use IEditorCodeView. */
export type { IEditorCodeView as CodeView };
