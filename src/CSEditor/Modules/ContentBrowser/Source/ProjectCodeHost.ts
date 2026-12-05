// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { ICodeHost } from "../../../../CSEngine/Modules/Editor/UIDesigner/Source/Code/CodeSession";

/** Project documents shared by the editor's browser and Monaco workspace. */
export class CSProjectCodeHost implements ICodeHost {
	public constructor(private readonly onSaved?: (path: string, text?: string, expected?: string) => void) {}

	public async Files(): Promise<string[]> {
		const response = await fetch("/cse-project.json");
		if (!response.ok) throw new Error("The project could not be read.");
		const body = await response.json() as { Source?: string[]; Content?: string[]; };
		return [...body.Source ?? [], ...body.Content ?? []].filter((path) => /\.(ts|tsx|cts|mts|cs|js|json|contract|cstables|csedata)$/i.test(path)).sort();
	}

	public async Read(path: string): Promise<string> {
		const response = await fetch(`/cse-text?path=${encodeURIComponent(path)}`);
		if (!response.ok) throw new Error("The file could not be opened.");
		const text = await response.text();
		return text;
	}

	public async Write(path: string, text: string, expected?: string): Promise<void> {
		if (expected === undefined) throw new Error("Open the file before saving.");
		const response = await fetch("/cse-text", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ Path: path, Text: text, Expected: expected }),
		});
		const result = await response.json() as { Error?: string; Path?: string; };
		if (!response.ok || result.Path !== path) throw new Error(result.Error ?? "The file could not be saved.");
		this.onSaved?.(path, text, expected);
	}
}

/** @deprecated Use CSProjectCodeHost. */
export { CSProjectCodeHost as ProjectCodeHost };
