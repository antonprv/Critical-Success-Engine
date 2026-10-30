// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** A frame can sample any of these consecutive physics steps. */
export const PhysicsSnapshotWindowSize = 4;
/** Must cover the render worker's outstanding frame requests. */
export const PhysicsSnapshotLeaseLimit = 2;
/** Current window, two pinned windows, and four messages in transit. */
export const PhysicsSnapshotBufferLimit = 16;

/**
 * Raw BODY_STRIDE records, including velocities. These may omit sleeping
 * bodies: a window's time range alone does not prove per-body coverage.
 */
export interface PhysicsRenderSnapshot {
	Type: "snapshot";
	Id: number;
	Epoch: number;
	/** Raw PhysicsWorld step, not GameLogic's loading-filtered step count. */
	Step: number;
	BodyCount: number;
	Buffer: ArrayBuffer;
	/** Native ports clone buffers; browser ports transfer them. */
	Copied: boolean;
}

export type PhysicsToRenderMessage =
	| PhysicsRenderSnapshot
	| { Type: "reset"; Epoch: number; }
	| { Type: "failed"; };

export type RenderToPhysicsMessage =
	| { Type: "return"; Id: number; Buffer: ArrayBuffer; }
	| { Type: "release"; Id: number; };
