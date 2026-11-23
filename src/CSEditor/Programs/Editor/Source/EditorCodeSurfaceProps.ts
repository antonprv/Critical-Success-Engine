// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { WinKit } from "@cse/ui";
import type { ProgramLook } from "@cse/program";

export function BuildCodeSurfaceProps(path: string, text: string, look: ReturnType<typeof ProgramLook>) {
	const language = path.endsWith(".json") ? "json"
		: path.endsWith(".ts") || path.endsWith(".cts") || path.endsWith(".mts") ? "typescript"
			: "plaintext";
	return {
		path, text, language, active: false,
		dark: look.Kit !== WinKit.Classic && look.Tailwind?.Dark === true,
	};
}
