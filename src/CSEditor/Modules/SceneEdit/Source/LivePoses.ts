// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	BlenderToLegacyRotation, BlenderToLegacyVector,
} from "../../../../CSEngine/Core/Source/Engine/Math/WorldBasis";
import type { FViewportMark } from "./EditorViewport";

/** One authored entity in the order the scene file was saved. */
export interface FLiveSceneEntity {
	Name: string;
	LocalId?: string;
}

/** One pose from GameLogic, in Blender axes, keyed by manifest index. */
export interface FLivePoseSample {
	sourceIndex: number;
	localEntityId?: string;
	pose: readonly number[];
}

/** Independent snapshot of the scene the game currently has loaded. */
export interface FLivePoseSnapshot {
	sceneId: string;
	sceneMismatch?: true;
	entities: readonly FLivePoseSample[];
}

/** Identity-only snapshot for hierarchy consumers. */
export interface FLiveMembershipSnapshot {
	sceneId: string;
	membershipOnly: true;
	sceneMismatch?: true;
	membershipRevision?: string;
	membershipUnchanged?: true;
	entities: readonly Pick<FLivePoseSample, "sourceIndex" | "localEntityId">[];
}

export function ReadLiveMembership(value: unknown): FLiveMembershipSnapshot | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	const snapshot = value as Partial<FLiveMembershipSnapshot>;
	return snapshot.membershipOnly === true && typeof snapshot.sceneId === "string" && Array.isArray(snapshot.entities)
		&& (snapshot.membershipRevision === undefined || (typeof snapshot.membershipRevision === "string" && snapshot.membershipRevision.length > 0 && snapshot.membershipRevision.length <= 128))
		&& (snapshot.membershipUnchanged === undefined || snapshot.membershipUnchanged === true)
		? snapshot as FLiveMembershipSnapshot : null;
}

/** Validates the same authored identity and order as a full pose snapshot. */
export function MatchLiveMembership(
	snapshot: FLiveMembershipSnapshot | null,
	sceneId: string,
	saved: readonly FLiveSceneEntity[],
): Pick<FLiveViewportPose, "Name">[] | null {
	if (!snapshot || snapshot.membershipUnchanged === true || snapshot.sceneMismatch === true || snapshot.sceneId !== sceneId || sceneId === "") return null;
	if (!Array.isArray(snapshot.entities) || !Array.isArray(saved)) return null;
	const members: Pick<FLiveViewportPose, "Name">[] = [];
	let previous = -1;
	for (const sample of snapshot.entities) {
		if (!sample || !Number.isInteger(sample.sourceIndex)) return null;
		const index = sample.sourceIndex;
		if (index <= previous || index < 0 || index >= saved.length) return null;
		previous = index;
		const entity = saved[index]!;
		const id = sample.localEntityId;
		if (typeof id === "string") {
			if (id !== entity.LocalId) return null;
		} else if (id !== undefined || entity.LocalId) return null;
		members.push({ Name: entity.Name });
	}
	return members;
}

/** A verified pose in the viewport's legacy axes. */
export interface FLiveViewportPose {
	Name: string;
	Position: [number, number, number];
	Rotation: [number, number, number, number];
}

/**
 * Maps a GameLogic snapshot onto the saved scene order.
 * Returns null when the scene or that order does not identify the samples.
 * The result is safe to show; it does not change the saved scene.
 */
export function MatchLivePoses(
	snapshot: FLivePoseSnapshot | null,
	sceneId: string,
	saved: readonly FLiveSceneEntity[],
): FLiveViewportPose[] | null {
	if (!snapshot || snapshot.sceneMismatch === true || snapshot.sceneId !== sceneId || sceneId === "") return null;
	if (!Array.isArray(snapshot.entities) || !Array.isArray(saved)) return null;
	const poses: FLiveViewportPose[] = [];
	let previous = -1;
	for (const sample of snapshot.entities) {
		if (!sample || !Number.isInteger(sample.sourceIndex)) return null;
		const index = sample.sourceIndex;
		if (index <= previous || index < 0 || index >= saved.length) return null;
		previous = index;
		const entity = saved[index]!;
		const id = sample.localEntityId;
		if (typeof id === "string") {
			if (id !== entity.LocalId) return null;
		} else if (id !== undefined || entity.LocalId) return null;
		const pose = sample.pose;
		if (!Array.isArray(pose) || pose.length !== 7 || pose.some((value) => typeof value !== "number" || !Number.isFinite(value))) return null;
		poses.push({
			Name: entity.Name,
			Position: BlenderToLegacyVector([pose[0]!, pose[1]!, pose[2]!]),
			Rotation: BlenderToLegacyRotation([pose[3]!, pose[4]!, pose[5]!, pose[6]!]),
		});
	}
	return poses;
}

/** Accepts only a snapshot object. Anything else, including a loading reply, is null. */
export function ReadLiveSnapshot(value: unknown): FLivePoseSnapshot | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	const snapshot = value as { sceneId?: unknown; entities?: unknown; membershipOnly?: unknown; };
	if (snapshot.membershipOnly !== undefined || typeof snapshot.sceneId !== "string" || !Array.isArray(snapshot.entities)) return null;
	return snapshot as FLivePoseSnapshot;
}

/**
 * Overlay verified poses on viewport marks.
 * An empty list leaves the marks unchanged.
 * hideMissing drops marks the verified snapshot did not include. The saved scene stays intact.
 */
export function ApplyLiveMarks(
	marks: readonly FViewportMark[],
	poses: readonly FLiveViewportPose[] | null,
	hideMissing = false,
): FViewportMark[] {
	if (!poses || (poses.length === 0 && !hideMissing)) return [...marks];
	const byName = new Map(poses.map((pose) => [pose.Name, pose]));
	const shown = marks.map<FViewportMark>((mark) => {
		const pose = byName.get(mark.Name);
		if (!pose) return { ...mark };
		return {
			...mark,
			X: pose.Position[0],
			Y: pose.Position[1],
			Z: pose.Position[2],
			Rotation: [pose.Rotation[0], pose.Rotation[1], pose.Rotation[2], pose.Rotation[3]],
		};
	});
	return hideMissing ? shown.filter((mark) => byName.has(mark.Name)) : shown;
}

/** @deprecated Use FLiveSceneEntity. */
export type { FLiveSceneEntity as LiveSceneEntity };

/** @deprecated Use FLivePoseSample. */
export type { FLivePoseSample as LivePoseSample };

/** @deprecated Use FLivePoseSnapshot. */
export type { FLivePoseSnapshot as LivePoseSnapshot };

/** @deprecated Use FLiveViewportPose. */
export type { FLiveViewportPose as LiveViewportPose };
