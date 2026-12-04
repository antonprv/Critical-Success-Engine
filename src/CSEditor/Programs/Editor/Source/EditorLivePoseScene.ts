// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { MatchLiveMembership, MatchLivePoses, ReadLiveMembership, ReadLiveSnapshot, type FLiveSceneEntity } from "../../../Modules/SceneEdit/Source/LivePoses";
import { ReadMapDocument, type FMapDocument } from "../../../../CSEngine/Core/Source/Engine/Scenes/MapDocument";

function ReadScene(text: string): FMapDocument | null {
	try { return ReadMapDocument(text); }
	catch { return null; }
}

/** Captures the authored entity order once for each preview. */
export class CSEditorLivePoseScene {
	private _scene: { Id: string; Order: FLiveSceneEntity[] } | null = null;
	private _read: { Text: string; Scene: { Id: string; Order: FLiveSceneEntity[] } | null } | null = null;

	private _membershipRevision = "";

	public get ExpectedSceneId(): string | undefined { return this._scene?.Id; }
	public get KnownMembershipRevision(): string { return this._membershipRevision; }

	public InspectorAddress(text: string | undefined, localId: string | undefined): { sceneId: string; sourceIndex: number; localEntityId: string; } | null {
		if (!this._scene || !localId || text === undefined || this.ReadSceneInternal(text)?.Id !== this._scene.Id) return null;
		const sourceIndex = this._scene.Order.findIndex(entity => entity.LocalId === localId);
		return sourceIndex < 0 ? null : { sceneId: this._scene.Id, sourceIndex, localEntityId: localId };
	}

	public Remember(text: string | undefined): void {
		if (this._scene || text === undefined) return;
		this._scene = this.ReadSceneInternal(text);
	}

	/** Cache validation by the exact authored document, including invalid source. */
	private ReadSceneInternal(text: string): { Id: string; Order: FLiveSceneEntity[] } | null {
		if (this._read?.Text === text) return this._read.Scene;
		const map = ReadScene(text);
		const scene = map ? {
			Id: map.id,
			Order: map.entities.map(({ name, localEntityId }) => ({ Name: name, LocalId: localEntityId })),
		} : null;
		this._read = { Text: text, Scene: scene };
		return scene;
	}

	/** Undefined keeps the current overlay. Null removes an unmatched overlay. */
	public Match(snapshot: unknown, text: string | undefined): ReturnType<typeof MatchLivePoses> | undefined {
		if (snapshot === null) return undefined;
		this._membershipRevision = "";
		this.Remember(text);
		const currentId = text === undefined ? null : this.ReadSceneInternal(text)?.Id;
		const parsed = ReadLiveSnapshot(snapshot);
		const scene = this._scene;
		return parsed && scene && currentId === scene.Id
			? MatchLivePoses(parsed, scene.Id, scene.Order)
			: null;
	}

	/** Identity-only replies never replace the last verified transform overlay. */
	public MatchMembership(snapshot: unknown, text: string | undefined): ReturnType<typeof MatchLiveMembership> | undefined {
		if (snapshot === null) return undefined;
		this.Remember(text);
		const currentId = text === undefined ? null : this.ReadSceneInternal(text)?.Id;
		const parsed = ReadLiveMembership(snapshot);
		const scene = this._scene;
		if (!parsed || !scene || currentId !== scene.Id || parsed.sceneId !== scene.Id || parsed.sceneMismatch === true) {
			this._membershipRevision = "";
			return null;
		}
		if (parsed.membershipUnchanged === true) {
			if (parsed.entities.length === 0 && this._membershipRevision !== "" && parsed.membershipRevision === this._membershipRevision) return undefined;
			this._membershipRevision = "";
			return null;
		}
		const matched = MatchLiveMembership(parsed, scene.Id, scene.Order);
		this._membershipRevision = matched ? parsed.membershipRevision ?? "" : "";
		return matched;
	}

	public Reset(): void { this._scene = null; this._read = null; this._membershipRevision = ""; }
}

/** @deprecated Use CSEditorLivePoseScene. */
export { CSEditorLivePoseScene as EditorLivePoseScene };
