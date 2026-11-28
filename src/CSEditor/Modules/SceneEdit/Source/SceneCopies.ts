// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSSceneEditorSession } from "./Session";
import { ReadScene } from "./SceneText";

/** One placed copy of a scene. The pair is the caller's address, not a name. */
export class CSSceneCopyStore {
	private readonly _copies = new Map<string, { State: string; LocationId: string; InstanceId: string; }>();

	public Unload(session: CSSceneEditorSession, locationId: string, instanceId: string): boolean {
		const key = Key(locationId, instanceId);
		if (!key) return false;
		this._copies.set(key, { State: session.CaptureState(), LocationId: locationId, InstanceId: instanceId });
		return true;
	}

	/** Puts that copy back. A missing copy leaves the open session alone. */
	public Load(session: CSSceneEditorSession, locationId: string, instanceId: string): boolean {
		const key = Key(locationId, instanceId);
		const found = key ? this._copies.get(key) : undefined;
		if (!found) return false;
		if (!session.RestoreState(found.State)) return false;
		session.BindPlacement(found.LocationId, found.InstanceId);
		return true;
	}

	/** Names and explicit ids of a copy that is not loaded into the session. */
	public Outline(locationId: string, instanceId: string): { Name: string; LocalId?: string; }[] | null {
		const key = Key(locationId, instanceId);
		const found = key ? this._copies.get(key) : undefined;
		if (!found) return null;
		let text = "";
		try {
			const parsed = JSON.parse(found.State) as { Text?: unknown; };
			if (typeof parsed.Text !== "string") return null;
			text = parsed.Text;
		} catch {
			return null;
		}
		const read = ReadScene(text);
		if (!read.Scene) return null;
		return read.Scene.Entities.map((entity) => ({
			Name: entity.Name,
			...(entity.LocalId ? { LocalId: entity.LocalId } : {}),
		}));
	}
}

function Key(locationId: string, instanceId: string): string | null {
	if (!locationId || locationId.trim() !== locationId) return null;
	if (!instanceId || instanceId.trim() !== instanceId) return null;
	return `${locationId}\n${instanceId}`;
}

/** @deprecated Use CSSceneCopyStore. */
export { CSSceneCopyStore as SceneCopies };
