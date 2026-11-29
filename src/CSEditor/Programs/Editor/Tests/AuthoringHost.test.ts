// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { RequireEditorHost } from "../Source/AuthoringHost";

it("requires the real Desktop preload contracts even on the internal Vite server", () => {
	const projects = { List: async () => [] };
	const designer = { Open: async () => null };
	const chrome = { Command: async () => ({ Maximized: false, Fullscreen: false }) };
	expect(() => RequireEditorHost({}, false)).toThrow(/desktop Electron/);
	expect(() => RequireEditorHost({ cse: { projects, designer } }, false)).toThrow(/desktop Electron/);
	expect(() => RequireEditorHost({ cseWindow: chrome }, false)).toThrow(/desktop Electron/);
	expect(() => RequireEditorHost({ cse: { projects }, cseWindow: chrome }, false)).toThrow(/desktop Electron/);
	expect(() => RequireEditorHost({ cse: { projects: {}, designer }, cseWindow: chrome }, false)).toThrow(/desktop Electron/);
	expect(() => RequireEditorHost({ cse: { projects, designer: {} }, cseWindow: chrome }, false)).toThrow(/desktop Electron/);
	expect(() => RequireEditorHost({ cse: { projects, designer }, cseWindow: {} }, false)).toThrow(/desktop Electron/);
	expect(() => RequireEditorHost({ cse: { projects, designer }, cseWindow: chrome }, false)).not.toThrow();
});

it("permits a browser only in an explicitly opted-in automation server", () => {
	expect(() => RequireEditorHost({}, true)).not.toThrow();
});
