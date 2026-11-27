// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** A frame can sample any of these consecutive physics steps. */
export const PhysicsSnapshotWindowSize = 4;
/** Must cover the render worker's outstanding frame requests. */
export const PhysicsSnapshotLeaseLimit = 2;
/** Current window, two pinned windows, and four messages in transit. */
export const PhysicsSnapshotBufferLimit = 16;

/** slot, entity id, motion version, position xyz, rotation xyzw. */
export const PhysicsRenderPoseStride = 10;

/**
 * Render poses are complete for bound dynamic bodies, including sleep.
 * Legacy packets without Format contain sparse BODY_STRIDE records.
 */
export interface FPhysicsRenderSnapshot {
	Type: "snapshot";
	Id: number;
	Epoch: number;
	/** Raw PhysicsWorld step, not GameLogic's loading-filtered step count. */
	Step: number;
	BodyCount: number;
	Format?: "render-poses";
	/** Unmarked packets use the legacy render basis. */
	Basis?: "blender";
	Buffer: ArrayBuffer;
	/** Native ports clone buffers; browser ports transfer them. */
	Copied: boolean;
}

export type FPhysicsToRenderMessage =
	| FPhysicsRenderSnapshot
	| { Type: "reset"; Epoch: number; }
	| { Type: "failed"; };

export type FRenderToPhysicsMessage =
	| { Type: "return"; Id: number; Buffer: ArrayBuffer; }
	| { Type: "release"; Id: number; };

/** @deprecated Use FPhysicsRenderSnapshot. */
export type { FPhysicsRenderSnapshot as PhysicsRenderSnapshot };

/** @deprecated Use FPhysicsToRenderMessage. */
export type { FPhysicsToRenderMessage as PhysicsToRenderMessage };

/** @deprecated Use FRenderToPhysicsMessage. */
export type { FRenderToPhysicsMessage as RenderToPhysicsMessage };
