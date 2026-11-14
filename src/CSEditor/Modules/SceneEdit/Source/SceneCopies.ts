// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EditorSession } from "./Session";

/** One placed copy of a scene. The pair is the caller's address, not a name. */
export class SceneCopies {
	private readonly _copies = new Map<string, { State: string; LocationId: string; InstanceId: string; }>();

	public Unload(session: EditorSession, locationId: string, instanceId: string): boolean {
		const key = Key(locationId, instanceId);
		if (!key) return false;
		this._copies.set(key, { State: session.CaptureState(), LocationId: locationId, InstanceId: instanceId });
		return true;
	}

	/** Puts that copy back. A missing copy leaves the open session alone. */
	public Load(session: EditorSession, locationId: string, instanceId: string): boolean {
		const key = Key(locationId, instanceId);
		const found = key ? this._copies.get(key) : undefined;
		if (!found) return false;
		return session.RestoreState(found.State);
	}
}

function Key(locationId: string, instanceId: string): string | null {
	if (!locationId || locationId.trim() !== locationId) return null;
	if (!instanceId || instanceId.trim() !== instanceId) return null;
	return `${locationId}\n${instanceId}`;
}
