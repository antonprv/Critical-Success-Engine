// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ReadProjectText, WriteProjectText } from "../../ContentBrowser/Source/ProjectStore";
import { PatchSceneSource, ReadSceneSource } from "./SceneSource";
import { IsMapPath, PatchMapSceneSource, ReadMapSceneSource } from "./MapSceneSource";

function ScenePath(path: string): boolean {
	return path.startsWith("Source/") && path.endsWith(".ts") && !path.endsWith(".d.ts");
}

/** Opens exactly one project source file, never a merged outline of several scenes. */
export function ReadSceneDocument(root: string, path: string) {
	if (!IsMapPath(path) && !ScenePath(path)) return { Error: "Choose a map in Content or a TypeScript scene in Source.", Code: "denied" };
	const text = ReadProjectText(root, path);
	if (text === null) return { Error: "The scene file could not be opened.", Code: "io" };
	const result = IsMapPath(path) ? ReadMapSceneSource(text) : ReadSceneSource(text);
	return "Error" in result ? { ...result, Code: "invalid" } : { Path: path, Text: text, Entities: result.Entities };
}

/** Uses the source snapshot as the write version. No failed patch reaches the file. */
export function SaveSceneDocument(root: string, path: string, expected: string, entities: unknown) {
	if (!IsMapPath(path) && !ScenePath(path)) return { Error: "Choose a map in Content or a TypeScript scene in Source.", Code: "denied" };
	const patch = IsMapPath(path) ? PatchMapSceneSource(expected, entities) : PatchSceneSource(expected, entities);
	if ("Error" in patch) return { ...patch, Code: "invalid" };
	const write = WriteProjectText(root, path, patch.Text, expected);
	return "Error" in write ? write : { Path: path, Text: patch.Text };
}
