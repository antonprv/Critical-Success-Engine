// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FTextEntity } from "./SceneText";

export interface FSceneFile { Path: string; Text: string; Entities: FTextEntity[]; Preview?: string; }

/** The active scene's disk identity, source version and last saved editor state. */
export class CSSceneDocument {
	public readonly Path: string;
	public Text: string;
	private _saved: string;
	private _saving = false;

	public constructor(file: FSceneFile) {
		this.Path = file.Path;
		this.Text = file.Text;
		this._saved = State(file.Entities);
	}

	public Changed(entities: readonly FTextEntity[]): boolean { return State(entities) !== this._saved; }

	public async Save(entities: readonly FTextEntity[]): Promise<string> {
		if (this._saving) return "The scene is still saving.";
		this._saving = true;
		const snapshot = JSON.stringify(entities);
		try {
			const response = await fetch("/cse-scene.json", {
				method: "POST", headers: { "content-type": "application/json" },
				body: JSON.stringify({ Path: this.Path, Expected: this.Text, Entities: JSON.parse(snapshot) }),
			});
			const result = await response.json() as { Path?: string; Text?: string; Error?: string; };
			if (!response.ok || result.Path !== this.Path || typeof result.Text !== "string") return result.Error ?? "The scene could not be saved. Your changes are still open.";
			this.Text = result.Text;
			this._saved = State(JSON.parse(snapshot));
			return `Saved ${this.Path}`;
		} catch { return "The scene could not be saved. Your changes are still open."; }
		finally { this._saving = false; }
	}
}

function State(value: unknown): string {
	return JSON.stringify(value, (_key, item: unknown) => {
		if (item !== null && typeof item === "object" && !Array.isArray(item)) return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)));
		return item;
	});
}

export async function OpenSceneDocument(path = "", includePreview = false): Promise<FSceneFile | { Error: string; }> {
	try {
		const response = await fetch(`/cse-scene.json?path=${encodeURIComponent(path)}${includePreview ? "&preview" : ""}`);
		const result = await response.json() as Partial<FSceneFile> & { Error?: string; };
		if (!response.ok || typeof result.Path !== "string" || typeof result.Text !== "string" || !Array.isArray(result.Entities)) return { Error: result.Error ?? "The scene could not be opened." };
		return result as FSceneFile;
	} catch { return { Error: "The scene could not be opened." }; }
}

export async function WriteMapPreview(path: string, image: string): Promise<boolean> {
	try {
		const response = await fetch(`/cse-map-preview?path=${encodeURIComponent(path)}`, {
			method: "POST", headers: { "content-type": "application/octet-stream" }, body: image,
		});
		return response.status === 204;
	} catch {
		return false;
	}
}

/** @deprecated Use CSSceneDocument. */
export { CSSceneDocument as SceneDocument };

/** @deprecated Use FSceneFile. */
export type { FSceneFile as SceneFile };
