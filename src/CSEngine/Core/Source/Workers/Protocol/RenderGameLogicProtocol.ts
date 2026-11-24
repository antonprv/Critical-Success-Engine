// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { RenderMsg, RendMesh, RendOpType } from "../Common/CommonEnums";
import type { FlatTransform, TransformBatchPayload } from "./TransformProtocol";

type Tuple3 = [number, number, number];

/** slot, entity id, version, epoch, first raw/logical step, enabled. */
export const PhysicsBindingStride = 7;

export interface ProbeLightingSource extends Omit<SurfaceLightmap, "path"> {}

export interface SurfaceLightmap {
	manifestUrl: string;
	path: string;
	expected: Parameters<typeof import("../../../../Modules/Engine/BakedLighting/Source/RenderPart").Part.LoadSurface>[2];
}

export type MeshDescriptor =
	| { shape: RendMesh.Sphere; diameter: number; }
	// full extents, same convention as PhysicsShapeDescriptor
	| { shape: RendMesh.Box; size: Tuple3; }
	// total height incl. caps, like Godot's CapsuleMesh
	| { shape: RendMesh.Capsule; radius: number; height: number; }
	| { shape: RendMesh.Cylinder; diameter: number; height: number; }
	| { shape: RendMesh.Triangles; vertices: number[]; lightmapUvs?: number[];
		lightmap?: SurfaceLightmap; }
	| { shape: RendMesh.Gltf; rootUrl: string; sceneFilename: string; }
	/**
	 * A light at the entity, its colour the entity's (a spot shines along the
	 * entity's forward, local -Z): candela, metres (0: no end), radians.
	 */
	| {
		shape: RendMesh.Light;
		kind: "Point" | "Spot";
		intensity: number;
		range: number;
		angle?: number;
		penumbra?: number;
	};

export interface CameraPose {
	/** Untagged custom sources retain the version-1 Y-up contract. */
	basis?: "blender";
	transform: FlatTransform;
	/** Vertical field of view in radians. */
	fov: number;
}

export type GameLogicToRenderMessage =
	| {
		operation: RendOpType.SpawnEntity;
		entityId: number;
		/** Its pose slot: what a frame names it by (Transform.Slot). */
		slot?: number;
		/** Internal geometry remains version 1; basis marks only the pose. */
		mesh: MeshDescriptor;
		transform: FlatTransform;
		basis?: "blender";
		color?: Tuple3;
	}
	| { operation: RendOpType.RemoveEntity; entityId: number; }
	| ( {
		operation: RendOpType.Frame;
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
		 * The SDF world's dynamic edits, packed (SdfDynamicEdits.Packed),
		 * when they changed since the last frame; else null. The world poses
		 * follow the frame basis and the shapes keep their local axes.
		 */
		sdfDynamic: Float32Array | null;
	} & TransformBatchPayload )
	| { operation: RendOpType.ClearScene; }
	| { operation: RendOpType.SetVisible; entityId: number; visible: boolean; }
	| { operation: RendOpType.SetColor; entityId: number; color: Tuple3; }
	| { operation: RendOpType.SetEnvironment; clearColor: Tuple3; probeLighting?: ProbeLightingSource; }
	| { operation: RendOpType.Sync; token: number; shaders?: boolean; };

export type RenderToGameLogicMessage =
	| { type: RenderMsg.Ready; }
	| { type: RenderMsg.AssetLoaded; entityId: number; }
	/**
	 * Posted once per rAF while fewer than two frames are outstanding - the
	 * frame clock for GameLogic's Update. `buffers`: the frames' pose buffers
	 * applied since the last request, back for reuse (transferred).
	 */
	| {
		type: RenderMsg.FrameRequest;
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
	| { type: RenderMsg.SyncAck; token: number; };
