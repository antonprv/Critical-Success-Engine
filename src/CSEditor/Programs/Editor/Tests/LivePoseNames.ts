// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FLivePoseSample,
	FLivePoseSnapshot,
	FLiveSceneEntity,
	FLiveViewportPose,
	LivePoseSample,
	LivePoseSnapshot,
	LiveSceneEntity,
	LiveViewportPose,
} from "../../../Modules/SceneEdit/Source/LivePoses";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
	(<T>() => T extends B ? 1 : 2) ? true : false;
type Check<T extends true> = T;
type Entity = Check<Equal<LiveSceneEntity, FLiveSceneEntity>>;
type Sample = Check<Equal<LivePoseSample, FLivePoseSample>>;
type Snapshot = Check<Equal<LivePoseSnapshot, FLivePoseSnapshot>>;
type Pose = Check<Equal<LiveViewportPose, FLiveViewportPose>>;

export type LivePoseNameParity = [Entity, Sample, Snapshot, Pose];
