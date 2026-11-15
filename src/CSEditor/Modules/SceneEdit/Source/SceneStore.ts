// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ReadProjectText, WriteProjectText } from "../../ContentBrowser/Source/ProjectStore";
import { PatchSceneSource, ReadSceneSource } from "./SceneSource";

function ScenePath(path: string): boolean {
	return path.startsWith("Source/") && path.endsWith(".ts") && !path.endsWith(".d.ts");
}

/** Opens exactly one project source file, never a merged outline of several scenes. */
export function ReadSceneDocument(root: string, path: string) {
	if (!ScenePath(path)) return { Error: "Choose a TypeScript scene in Source.", Code: "denied" };
	const text = ReadProjectText(root, path);
	if (text === null) return { Error: "The scene file could not be opened.", Code: "io" };
	const result = ReadSceneSource(text);
	return "Error" in result ? { ...result, Code: "invalid" } : { Path: path, Text: text, Entities: result.Entities };
}

/** Uses the source snapshot as the write version. No failed patch reaches the file. */
export function SaveSceneDocument(root: string, path: string, expected: string, entities: unknown) {
	if (!ScenePath(path)) return { Error: "Choose a TypeScript scene in Source.", Code: "denied" };
	const patch = PatchSceneSource(expected, entities);
	if ("Error" in patch) return { ...patch, Code: "invalid" };
	const write = WriteProjectText(root, path, patch.Text, expected);
	return "Error" in write ? write : { Path: path, Text: patch.Text };
}
