// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import { FVec3 } from "./Vec3";

export type FQuatTuple = [number, number, number, number];

/**
 * Unit quaternion (x, y, z, w), same layout as System.Numerics.Quaternion and
 * three.js's Quaternion.
 */
export class FQuat {
	public X: number;

	public Y: number;

	public Z: number;

	public W: number;

	public constructor(
		x: number = 0,
		y: number = 0,
		z: number = 0,
		w: number = 1,
	) {
		this.X = x;
		this.Y = y;
		this.Z = z;
		this.W = w;
	}

	public static Identity(): FQuat {
		return new FQuat( 0, 0, 0, 1 );
	}

	public static FromTuple( tuple: Readonly<FQuatTuple> ): FQuat {
		return new FQuat( tuple[0], tuple[1], tuple[2], tuple[3] );
	}

	public ToTuple(): FQuatTuple {
		return [this.X, this.Y, this.Z, this.W];
	}

	public static FromAxisAngle( axis: FVec3, angleRadians: number ): FQuat {
		const length = axis.Length();

		return length > 1e-12
			? new FQuat().SetAxisAngle(
				axis.X / length,
				axis.Y / length,
				axis.Z / length,
				angleRadians,
			)
			: new FQuat().SetAxisAngle( 0, 0, 0, angleRadians );
	}

	/**
	 * This rotation becomes `angleRadians` about the unit axis (x, y, z) -
	 * FromAxisAngle without making anything (a per-frame spin).
	 */
	public SetAxisAngle(
		x: number,
		y: number,
		z: number,
		angleRadians: number,
	): this {
		const half = angleRadians * 0.5;
		const s = FMath.FastSin( half );

		return this.Set( x * s, y * s, z * s, FMath.FastCos( half ) );
	}

	/** Yaw about +Z, then pitch about the yawed +X axis; radians. */
	public static FromYawPitch( yaw: number, pitch: number ): FQuat {
		return new FQuat().SetYawPitch( yaw, pitch );
	}

	/** Blender world orientation: identity faces +Y with +Z up. */
	public SetYawPitch( yaw: number, pitch: number ): this {
		const sy = FMath.FastSin( yaw * 0.5 );
		const cy = FMath.FastCos( yaw * 0.5 );
		const sp = FMath.FastSin( pitch * 0.5 );
		const cp = FMath.FastCos( pitch * 0.5 );

		return this.Set( cy * sp, sy * sp, sy * cp, cy * cp );
	}

	/** Aim local +Y at the target, using +Z as the default up hint. */
	public static LookAt( from: FVec3, to: FVec3, up: FVec3 = FVec3.Up() ): FQuat {
		const legacy = FQuat.LegacyLookAt(
			new FVec3( from.X, from.Z, -from.Y ),
			new FVec3( to.X, to.Z, -to.Y ),
			new FVec3( up.X, up.Z, -up.Y ),
		);

		return new FQuat( legacy.X, -legacy.Z, legacy.Y, legacy.W );
	}

	/**
	 * Version-1 compatibility: yaw about +Y then pitch about the yawed X axis.
	 * Angles in radians; native world callers use FromYawPitch.
	 */
	public static FromLegacyYawPitch( yaw: number, pitch: number ): FQuat {
		return new FQuat().SetLegacyYawPitch( yaw, pitch );
	}

	/** This rotation becomes FromLegacyYawPitch( yaw, pitch ), in place. */
	public SetLegacyYawPitch( yaw: number, pitch: number ): this {
		const sy = FMath.FastSin( yaw * 0.5 );
		const cy = FMath.FastCos( yaw * 0.5 );
		const sp = FMath.FastSin( pitch * 0.5 );
		const cp = FMath.FastCos( pitch * 0.5 );

		// (0, sy, 0, cy) * (sp, 0, 0, cp)
		return this.Set( cy * sp, sy * cp, -sy * sp, cy * cp );
	}

	/**
	 * Orientation whose forward (-Z) axis points from `from` towards `to`, with
	 * +Y as the up hint. Version-1 compatibility; native callers use LookAt.
	 */
	public static LegacyLookAt(
		from: FVec3,
		to: FVec3,
		up: FVec3 = new FVec3( 0, 1, 0 ),
	): FQuat {
		const back = from.Sub( to ).Normalized();

		if ( back.LengthSq() < 1e-12 ) {
			return FQuat.Identity();
		}

		let right = up.Cross( back );

		if ( right.LengthSq() < 1e-12 ) {
			right = new FVec3( 1, 0, 0 );
		}
		right = right.Normalized();
		const trueUp = back.Cross( right );

		// Rotation matrix with columns (right, trueUp, back) -> quaternion.
		const m00 = right.X,
			m01 = trueUp.X,
			m02 = back.X;
		const m10 = right.Y,
			m11 = trueUp.Y,
			m12 = back.Y;
		const m20 = right.Z,
			m21 = trueUp.Z,
			m22 = back.Z;
		const trace = m00 + m11 + m22;

		let result: FQuat;

		if ( trace > 0 ) {
			const s = FMath.Sqrt( trace + 1 ) * 2;
			result = new FQuat(
				( m21 - m12 ) / s,
				( m02 - m20 ) / s,
				( m10 - m01 ) / s,
				0.25 * s,
			);
		} else if ( m00 > m11 && m00 > m22 ) {
			const s = FMath.Sqrt( 1 + m00 - m11 - m22 ) * 2;
			result = new FQuat(
				0.25 * s,
				( m01 + m10 ) / s,
				( m02 + m20 ) / s,
				( m21 - m12 ) / s,
			);
		} else if ( m11 > m22 ) {
			const s = FMath.Sqrt( 1 + m11 - m00 - m22 ) * 2;
			result = new FQuat(
				( m01 + m10 ) / s,
				0.25 * s,
				( m12 + m21 ) / s,
				( m02 - m20 ) / s,
			);
		} else {
			const s = FMath.Sqrt( 1 + m22 - m00 - m11 ) * 2;
			result = new FQuat(
				( m02 + m20 ) / s,
				( m12 + m21 ) / s,
				0.25 * s,
				( m10 - m01 ) / s,
			);
		}
		return result.Normalized();
	}

	public Clone(): FQuat {
		return new FQuat( this.X, this.Y, this.Z, this.W );
	}

	public CopyFrom( other: FQuat ): this {
		this.X = other.X;
		this.Y = other.Y;
		this.Z = other.Z;
		this.W = other.W;
		return this;
	}

	public Set( x: number, y: number, z: number, w: number ): this {
		this.X = x;
		this.Y = y;
		this.Z = z;
		this.W = w;
		return this;
	}

	/** Hamilton product: the result applies `other` first, then `this`. */
	public Mul( other: FQuat ): FQuat {
		return new FQuat(
			this.W * other.X
				+ this.X * other.W
				+ this.Y * other.Z
				- this.Z * other.Y,
			this.W * other.Y
				- this.X * other.Z
				+ this.Y * other.W
				+ this.Z * other.X,
			this.W * other.Z
				+ this.X * other.Y
				- this.Y * other.X
				+ this.Z * other.W,
			this.W * other.W
				- this.X * other.X
				- this.Y * other.Y
				- this.Z * other.Z,
		);
	}

	/**
	 * This becomes `after` * this, in place: this rotation, then `after` (a
	 * spin added to a pose each frame without making anything).
	 */
	public Premultiply( after: FQuat ): this {
		const { X: x, Y: y, Z: z, W: w } = this;

		return this.Set(
			after.W * x + after.X * w + after.Y * z - after.Z * y,
			after.W * y - after.X * z + after.Y * w + after.Z * x,
			after.W * z + after.X * y - after.Y * x + after.Z * w,
			after.W * w - after.X * x - after.Y * y - after.Z * z,
		);
	}

	public Inverse(): FQuat {
		const lengthSq = this.X * this.X
			+ this.Y * this.Y
			+ this.Z * this.Z
			+ this.W * this.W;

		if ( lengthSq < 1e-12 ) {
			return FQuat.Identity();
		}
		return new FQuat(
			-this.X / lengthSq,
			-this.Y / lengthSq,
			-this.Z / lengthSq,
			this.W / lengthSq,
		);
	}

	public Normalized(): FQuat {
		const length = FMath.Sqrt(
			this.X * this.X
				+ this.Y * this.Y
				+ this.Z * this.Z
				+ this.W * this.W,
		);

		return length > 1e-12
			? new FQuat(
				this.X / length,
				this.Y / length,
				this.Z / length,
				this.W / length,
			)
			: FQuat.Identity();
	}

	/** The vector (x, y, z) rotated, written into `out` (nothing made). */
	public RotateInto( x: number, y: number, z: number, out: FVec3 ): FVec3 {
		const qx = this.X,
			qy = this.Y,
			qz = this.Z,
			qw = this.W;
		const tx = 2 * ( qy * z - qz * y );
		const ty = 2 * ( qz * x - qx * z );
		const tz = 2 * ( qx * y - qy * x );

		return out.Set(
			x + qw * tx + ( qy * tz - qz * ty ),
			y + qw * ty + ( qz * tx - qx * tz ),
			z + qw * tz + ( qx * ty - qy * tx ),
		);
	}

	public Rotate( v: FVec3 ): FVec3 {
		// v' = v + 2w(q x v) + 2 q x (q x v)
		const qx = this.X,
			qy = this.Y,
			qz = this.Z,
			qw = this.W;
		const tx = 2 * ( qy * v.Z - qz * v.Y );
		const ty = 2 * ( qz * v.X - qx * v.Z );
		const tz = 2 * ( qx * v.Y - qy * v.X );

		return new FVec3(
			v.X + qw * tx + ( qy * tz - qz * ty ),
			v.Y + qw * ty + ( qz * tx - qx * tz ),
			v.Z + qw * tz + ( qx * ty - qy * tx ),
		);
	}

	/**
	 * Normalised lerp between two rotations kept as numbers (a pose history),
	 * written into `out` at `offset` (x, y, z, w) - nothing made. Along the
	 * shorter arc; between two physics steps (small angles) it is slerp to the
	 * eye at a fraction of the cost (no acos, no sines: ~8x cheaper).
	 */
	public static NlerpInto(
		poses: ArrayLike<number>,
		from: number,
		to: number,
		t: number,
		out: Float64Array,
		offset: number,
	): void {
		const ax = poses[from]!;
		const ay = poses[from + 1]!;
		const az = poses[from + 2]!;
		const aw = poses[from + 3]!;
		let bx = poses[to]!;
		let by = poses[to + 1]!;
		let bz = poses[to + 2]!;
		let bw = poses[to + 3]!;

		if ( ax * bx + ay * by + az * bz + aw * bw < 0 ) {
			bx = -bx;
			by = -by;
			bz = -bz;
			bw = -bw;
		}
		const x = ax + ( bx - ax ) * t;
		const y = ay + ( by - ay ) * t;
		const z = az + ( bz - az ) * t;
		const w = aw + ( bw - aw ) * t;
		const inverse = 1 / Math.sqrt( x * x + y * y + z * z + w * w );

		out[offset] = x * inverse;
		out[offset + 1] = y * inverse;
		out[offset + 2] = z * inverse;
		out[offset + 3] = w * inverse;
	}

	/**
	 * Slerp between two rotations kept as numbers (a pose history), written
	 * into `out` at `offset` (x, y, z, w) - nothing made.
	 */
	public static SlerpInto(
		poses: ArrayLike<number>,
		from: number,
		to: number,
		t: number,
		out: Float64Array,
		offset: number,
	): void {
		const ax = poses[from]!,
			ay = poses[from + 1]!,
			az = poses[from + 2]!;
		const aw = poses[from + 3]!;
		let bx = poses[to]!,
			by = poses[to + 1]!,
			bz = poses[to + 2]!;
		let bw = poses[to + 3]!;
		let cosHalfTheta = ax * bx + ay * by + az * bz + aw * bw;

		if ( cosHalfTheta < 0 ) {
			bx = -bx;
			by = -by;
			bz = -bz;
			bw = -bw;
			cosHalfTheta = -cosHalfTheta;
		}
		let ratioA = 1 - t;
		let ratioB = t;

		if ( cosHalfTheta <= 0.9995 ) {
			const halfTheta = FMath.FastAcos( cosHalfTheta );
			const sinHalfTheta = FMath.Sqrt( 1 - cosHalfTheta * cosHalfTheta );

			ratioA = FMath.FastSin( ( 1 - t ) * halfTheta ) / sinHalfTheta;
			ratioB = FMath.FastSin( t * halfTheta ) / sinHalfTheta;
		}
		let x = ax * ratioA + bx * ratioB,
			y = ay * ratioA + by * ratioB;
		let z = az * ratioA + bz * ratioB,
			w = aw * ratioA + bw * ratioB;

		if ( cosHalfTheta > 0.9995 ) {
			// nearly identical: the lerp, renormalised
			const length = FMath.Sqrt( x * x + y * y + z * z + w * w );

			x /= length;
			y /= length;
			z /= length;
			w /= length;
		}
		out[offset] = x;
		out[offset + 1] = y;
		out[offset + 2] = z;
		out[offset + 3] = w;
	}

	public static Slerp( from: FQuat, to: FQuat, t: number ): FQuat {
		let cosHalfTheta = from.X * to.X
			+ from.Y * to.Y
			+ from.Z * to.Z
			+ from.W * to.W;
		let target = to;

		if ( cosHalfTheta < 0 ) {
			// Take the short way round.
			target = new FQuat( -to.X, -to.Y, -to.Z, -to.W );
			cosHalfTheta = -cosHalfTheta;
		}

		if ( cosHalfTheta > 0.9995 ) {
			// Nearly identical: lerp + renormalise avoids dividing by sin(~0).
			return new FQuat(
				from.X + ( target.X - from.X ) * t,
				from.Y + ( target.Y - from.Y ) * t,
				from.Z + ( target.Z - from.Z ) * t,
				from.W + ( target.W - from.W ) * t,
			).Normalized();
		}

		const halfTheta = FMath.FastAcos( cosHalfTheta );
		const sinHalfTheta = FMath.Sqrt( 1 - cosHalfTheta * cosHalfTheta );
		const ratioA = FMath.FastSin( ( 1 - t ) * halfTheta ) / sinHalfTheta;
		const ratioB = FMath.FastSin( t * halfTheta ) / sinHalfTheta;

		return new FQuat(
			from.X * ratioA + target.X * ratioB,
			from.Y * ratioA + target.Y * ratioB,
			from.Z * ratioA + target.Z * ratioB,
			from.W * ratioA + target.W * ratioB,
		);
	}
}

/** @deprecated Use FQuatTuple. */
export type { FQuatTuple as QuatTuple };

/** @deprecated Use FQuat. */
export { FQuat as Quat };
