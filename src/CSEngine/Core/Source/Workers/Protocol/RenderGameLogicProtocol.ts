// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { ERenderMsg, ERendMesh, ERendOpType } from "../Common/CommonEnums";
import type { FFlatTransform, FTransformBatchPayload } from "./TransformProtocol";

type FTuple3 = [number, number, number];

/** slot, entity id, version, epoch, first raw/logical step, enabled. */
export const PhysicsBindingStride = 7;

export type FProbeLightingSource = Omit<FSurfaceLightmap, "path">;

export interface FSurfaceLightmap {
	manifestUrl: string;
	path: string;
	expected: Parameters<typeof import( "../../../../Modules/Engine/BakedLighting/Source/RenderPart" ).Part.LoadSurface>[2];
}

export type FMeshDescriptor =
	| { shape: ERendMesh.Sphere; diameter: number; }
	// full extents, same convention as PhysicsShapeDescriptor
	| { shape: ERendMesh.Box; size: FTuple3; }
	// total height incl. caps, like Godot's CapsuleMesh
	| { shape: ERendMesh.Capsule; radius: number; height: number; }
	| { shape: ERendMesh.Cylinder; diameter: number; height: number; }
	| { shape: ERendMesh.Triangles; vertices: number[]; lightmapUvs?: number[];
		lightmap?: FSurfaceLightmap; }
	| { shape: ERendMesh.Gltf; rootUrl: string; sceneFilename: string;
		scale?: FTuple3; }
	/**
	 * A light at the entity, its colour the entity's (a spot shines along the
	 * entity's forward, local -Z): candela, metres (0: no end), radians.
	 */
	| {
		shape: ERendMesh.Light;
		kind: "Point" | "Spot";
		intensity: number;
		range: number;
		angle?: number;
		penumbra?: number;
	};

export interface FCameraPose {
	/** Untagged custom sources retain the version-1 Y-up contract. */
	basis?: "blender";
	transform: FFlatTransform;
	/** Vertical field of view in radians. */
	fov: number;
}

export type FGameLogicToRenderMessage =
	| {
		operation: ERendOpType.SpawnEntity;
		entityId: number;
		/** Its pose slot: what a frame names it by (Transform.Slot). */
		slot?: number;
		/** Internal geometry remains version 1; basis marks only the pose. */
		mesh: FMeshDescriptor;
		transform: FFlatTransform;
		basis?: "blender";
		color?: FTuple3;
	}
	| { operation: ERendOpType.RemoveEntity; entityId: number; }
	| ( {
		operation: ERendOpType.Frame;
		frameId: number;
		basis?: "blender";
		/** Loading service reply: retire lead without requiring a draw. */
		loading?: boolean;
		/** Physics-step time shared by this frame's poses and camera. */
		renderStep: number;
		/** Same frame time, converted to the raw physics clock. */
		physicsEpoch?: number;
		physicsRenderStep?: number;
		/**
		 * Binding deltas in FIFO frame order; returned separately for reuse.
		 */
		physicsBindings?: { buffer: ArrayBuffer; count: number; };
		/**
		 * The poses, then the camera (CAMERA_STRIDE doubles); empty while a
		 * scene loads (no camera).
		 */
		/**
		 * The SDF world's dynamic edits, packed (CSSdfDynamicEdits.Packed),
		 * when they changed since the last frame; else null. The world poses
		 * follow the frame basis and the shapes keep their local axes.
		 */
		sdfDynamic: Float32Array | null;
	} & FTransformBatchPayload )
	| { operation: ERendOpType.ClearScene; }
	| { operation: ERendOpType.SetVisible; entityId: number; visible: boolean; }
	| { operation: ERendOpType.SetColor; entityId: number; color: FTuple3; }
	| { operation: ERendOpType.SetEnvironment; clearColor: FTuple3; probeLighting?: FProbeLightingSource; }
	| { operation: ERendOpType.Sync; token: number; shaders?: boolean; }
	| { operation: ERendOpType.LoadModelCollision; token: number; url: string; };

export type FRenderToGameLogicMessage =
	| { type: ERenderMsg.Ready; }
	| { type: ERenderMsg.AssetLoaded; entityId: number; }
	/**
	 * Posted once per rAF while fewer than two frames are outstanding - the
	 * frame clock for GameLogic's Update. `buffers`: the frames' pose buffers
	 * applied since the last request, back for reuse (transferred).
	 */
	| {
		type: ERenderMsg.FrameRequest;
		frameId: number;
		time: number;
		/** A pinned raw snapshot window, not yet per-body pose readiness. */
		physicsEpoch?: number;
		/** Raw physics indices: require conversion from Time.RenderStep. */
		physicsFirstStep?: number;
		physicsLastStep?: number;
		buffers?: ArrayBuffer[];
		physicsBindingBuffers?: ArrayBuffer[];
	}
	| { type: ERenderMsg.SyncAck; token: number; }
	| {
		type: ERenderMsg.ModelCollision;
		token: number;
		result: { points: number[]; } | { error: string; };
	};

/** @deprecated Use FProbeLightingSource. */
export type { FProbeLightingSource as ProbeLightingSource };

/** @deprecated Use FGameLogicToRenderMessage. */
export type { FGameLogicToRenderMessage as GameLogicToRenderMessage };

/** @deprecated Use FRenderToGameLogicMessage. */
export type { FRenderToGameLogicMessage as RenderToGameLogicMessage };

/** @deprecated Use FSurfaceLightmap. */
export type { FSurfaceLightmap as SurfaceLightmap };

/** @deprecated Use FMeshDescriptor. */
export type { FMeshDescriptor as MeshDescriptor };

/** @deprecated Use FCameraPose. */
export type { FCameraPose as CameraPose };
