// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Runtime quaternion (x, y, z, w). Identity looks along the world's axes. */
export type FQuatTuple = readonly [number, number, number, number];

/** @deprecated Use FQuatTuple. */
export type { FQuatTuple as QuatTuple };

/** Euler angles in degrees. X is pitch, Y is yaw, Z is roll, matching Babylon's inspector vector. */
export type FSceneEulerDegrees = readonly [number, number, number];

export const IdentityRotation: FQuatTuple = [0, 0, 0, 1];

/** True when four finite numbers are a unit quaternion. */
export function IsUnitQuaternion(value: readonly number[]): value is FQuatTuple {
	if (value.length !== 4 || value.some((item) => !Number.isFinite(item))) return false;
	const x = value[0] ?? 0;
	const y = value[1] ?? 0;
	const z = value[2] ?? 0;
	const w = value[3] ?? 0;
	return Math.abs(Math.hypot(x, y, z, w) - 1) <= 1e-4;
}

/** Babylon RotationYawPitchRoll: yaw around Y, then pitch around X, then roll around Z. */
export function QuaternionFromDegrees(degrees: FSceneEulerDegrees): FQuatTuple {
	const pitch = degrees[0] * Math.PI / 180;
	const yaw = degrees[1] * Math.PI / 180;
	const roll = degrees[2] * Math.PI / 180;
	const halfRoll = roll * 0.5;
	const halfPitch = pitch * 0.5;
	const halfYaw = yaw * 0.5;
	const sinRoll = Math.sin(halfRoll);
	const cosRoll = Math.cos(halfRoll);
	const sinPitch = Math.sin(halfPitch);
	const cosPitch = Math.cos(halfPitch);
	const sinYaw = Math.sin(halfYaw);
	const cosYaw = Math.cos(halfYaw);
	return Clean([
		cosYaw * sinPitch * cosRoll + sinYaw * cosPitch * sinRoll,
		sinYaw * cosPitch * cosRoll - cosYaw * sinPitch * sinRoll,
		cosYaw * cosPitch * sinRoll - sinYaw * sinPitch * cosRoll,
		cosYaw * cosPitch * cosRoll + sinYaw * sinPitch * sinRoll,
	]);
}

/** The inspector vector, in degrees. A stored quaternion stays the manifest value. */
export function DegreesFromQuaternion(quaternion: FQuatTuple): FSceneEulerDegrees {
	const [x, y, z, w] = quaternion;
	const x2 = x + x;
	const y2 = y + y;
	const z2 = z + z;
	const xx = x * x2;
	const xy = x * y2;
	const xz = x * z2;
	const yy = y * y2;
	const yz = y * z2;
	const zz = z * z2;
	const wx = w * x2;
	const wy = w * y2;
	const wz = w * z2;
	const m11 = 1 - (yy + zz);
	const m13 = xz + wy;
	const m21 = xy + wz;
	const m22 = 1 - (xx + zz);
	const m23 = yz - wx;
	const m31 = xz - wy;
	const m33 = 1 - (xx + yy);
	const pitch = Math.asin(-Clamp(m23, -1, 1));
	let yaw = 0;
	let roll = 0;
	if (Math.abs(m23) < 0.9999999) {
		yaw = Math.atan2(m13, m33);
		roll = Math.atan2(m21, m22);
	} else {
		yaw = Math.atan2(-m31, m11);
		roll = 0;
	}
	return [Degrees(pitch), Degrees(yaw), Degrees(roll)];
}

export function FormatDegrees(value: number): string {
	const rounded = Math.round(value * 1000) / 1000;
	if (Object.is(rounded, -0) || Math.abs(rounded) < 0.0005) return "0";
	return String(rounded);
}

function Clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

function Degrees(radians: number): number {
	const value = radians * 180 / Math.PI;
	const wrapped = ((value + 180) % 360 + 360) % 360 - 180;
	return Math.round(wrapped * 1000) / 1000;
}

function Clean(value: FQuatTuple): FQuatTuple {
	return value.map((item) => {
		const rounded = Math.round(item * 1e6) / 1e6;
		return Object.is(rounded, -0) ? 0 : rounded;
	}) as unknown as FQuatTuple;
}

/** @deprecated Use FSceneEulerDegrees. */
export type { FSceneEulerDegrees as EulerDegrees };
