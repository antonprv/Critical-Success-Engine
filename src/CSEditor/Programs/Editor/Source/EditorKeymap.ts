// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { HotkeyOf, ParseHotkey } from "@cse/ui";

export interface FKeyBinding { Primary: string; Secondary: string; }

/** Editor commands that can be pressed. The spare binding starts empty. */
export const EditorCommands: { Id: string; Label: string; Primary: string; }[] = [
	{ Id: "save", Label: "Save", Primary: "Ctrl+S" },
	{ Id: "undo", Label: "Undo", Primary: "Ctrl+Z" },
	{ Id: "redo", Label: "Redo", Primary: "Ctrl+Y" },
	{ Id: "duplicate", Label: "Duplicate entity", Primary: "Ctrl+D" },
	{ Id: "copy", Label: "Copy entity", Primary: "Ctrl+C" },
	{ Id: "cut", Label: "Cut entity", Primary: "Ctrl+X" },
	{ Id: "paste", Label: "Paste entity", Primary: "Ctrl+V" },
	{ Id: "delete", Label: "Delete entity", Primary: "Delete" },
	{ Id: "content-browser", Label: "Content Browser", Primary: "Ctrl+Space" },
	{ Id: "select", Label: "Select", Primary: "Q" },
	{ Id: "move", Label: "Move", Primary: "W" },
	{ Id: "rotate", Label: "Rotate", Primary: "E" },
	{ Id: "scale", Label: "Scale", Primary: "R" },
	{ Id: "freeflow", Label: "Freeflow", Primary: "5" },
	{ Id: "cycle-tool", Label: "Cycle transform", Primary: "Space" },
	{ Id: "frame", Label: "Frame selection", Primary: "F" },
	{ Id: "toggle-snap", Label: "Toggle snapping", Primary: "Shift+Tab" },
];

export function DefaultKeymap(): Record<string, FKeyBinding> {
	return Object.fromEntries(EditorCommands.map((command) => [command.Id, { Primary: command.Primary, Secondary: "" }]));
}

function Chord(value: unknown, fallback: string): string {
	if (typeof value !== "string" || value === "") return fallback;
	return ParseHotkey(value) ?? fallback;
}

/** Keeps a saved map on the known commands. A missing spare stays empty. */
export function ReadKeymap(raw: unknown): Record<string, FKeyBinding> {
	const map = DefaultKeymap();
	let parsed: unknown = raw;
	if (typeof raw === "string" && raw) {
		try { parsed = JSON.parse(raw); } catch { return map; }
	}
	if (!parsed || typeof parsed !== "object") return map;
	for (const command of EditorCommands) {
		const entry = (parsed as Record<string, unknown>)[command.Id];
		if (!entry || typeof entry !== "object") continue;
		const record = entry as { Primary?: unknown; Secondary?: unknown; };
		map[command.Id] = {
			Primary: Chord(record.Primary, command.Primary),
			Secondary: typeof record.Secondary === "string" && record.Secondary ? ParseHotkey(record.Secondary) ?? "" : "",
		};
	}
	return map;
}

/** The physical key, so a Russian layout still reports KeyW for the W key. */
export function PhysicalCode(event: Pick<KeyboardEvent, "code" | "key">): string {
	if (event.code && event.code !== "Unidentified") return event.code;
	const key = event.key;
	if (/^[A-Za-z]$/.test(key)) return `Key${key.toUpperCase()}`;
	if (/^[0-9]$/.test(key)) return `Digit${key}`;
	if (key === " ") return "Space";
	if (key === "-" || key === "_") return "Minus";
	if (key === "=" || key === "+") return "Equal";
	return key;
}

export function Pressed(map: Record<string, FKeyBinding>, id: string, event: KeyboardEvent): boolean {
	const binding = map[id];
	if (!binding) return false;
	const chord = HotkeyOf({ key: event.key, code: PhysicalCode(event), ctrlKey: event.ctrlKey, altKey: event.altKey, shiftKey: event.shiftKey, metaKey: event.metaKey });
	return chord === binding.Primary || (binding.Secondary !== "" && chord === binding.Secondary);
}

/** @deprecated Use FKeyBinding. */
export type { FKeyBinding as KeyBinding };
