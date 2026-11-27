// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Flat [posX, posY, posZ, quatX, quatY, quatZ, quatW]. */
export type FFlatTransform = [
	number,
	number,
	number,
	number,
	number,
	number,
	number,
];

/**
 * Float64 slots per entity in a render transform batch (GameLogic -> Render).
 */
// [renderSlot, posX, posY, posZ, quatX, quatY, quatZ, quatW]
export const TRANSFORM_STRIDE = 8;

/**
 * Float64 slots per body in a physics step snapshot (Physics -> GameLogic).
 * GameLogic needs velocities too (so scripts can read
 * `RigidBody.LinearVelocity` synchronously), which is why this is wider than
 * the render-side stride.
 */
// [entityId, pos(3), quat(4), linearVelocity(3), angularVelocity(3)]
export const BODY_STRIDE = 14;

/**
 * Float64 slots per character in a physics step snapshot: results of that
 * step's MoveCharacter.
 */
// [entityId, isOnFloor(0/1), floorNormal(3), groundEntityId, velocity(3)]
export const CHARACTER_STRIDE = 9;

/**
 * Float64 slots of the camera in a frame's buffer, right after its
 * `entityCount` poses: no object of its own to clone a frame.
 */
// [has camera (0/1), posX, posY, posZ, quatX, quatY, quatZ, quatW, fov]
export const CAMERA_STRIDE = 9;

/**
 * Sent in the transfer list: the receiver reads it right away and never keeps
 * it. `buffer.byteLength` may exceed `count * stride * 8`, so iterate up to
 * `count`.
 */
export interface FTransformBatchPayload {
	entityCount: number;
	buffer: ArrayBuffer;
}

/** @deprecated Use FFlatTransform. */
export type { FFlatTransform as FlatTransform };

/** @deprecated Use FTransformBatchPayload. */
export type { FTransformBatchPayload as TransformBatchPayload };
