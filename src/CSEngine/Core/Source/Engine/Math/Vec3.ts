// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";

export type FVec3Tuple = [number, number, number];

/**
 * Same value as FMath.KINDA_SMALL_NUMBER in the Godot project
 * (Framework/Math/Core/Constants.cs).
 */
export const KindaSmallNumber = 0.001;

/**
 * Mutable 3D vector, named like System.Numerics / Godot. Right-handed Blender
 * world axes: +X right, +Y forward, +Z up.
 */
export class FVec3 {
	public X: number;

	public Y: number;

	public Z: number;

	public constructor( x: number = 0, y: number = 0, z: number = 0 ) {
		this.X = x;
		this.Y = y;
		this.Z = z;
	}

	public static Zero(): FVec3 {
		return new FVec3( 0, 0, 0 );
	}

	public static One(): FVec3 {
		return new FVec3( 1, 1, 1 );
	}

	public static Up(): FVec3 {
		return new FVec3( 0, 0, 1 );
	}

	public static Forward(): FVec3 {
		return new FVec3( 0, 1, 0 );
	}

	/** Version-1 game/asset coordinates only; prefer Up for world code. */
	public static LegacyUp(): FVec3 {
		return new FVec3( 0, 1, 0 );
	}

	/** Version-1 game/asset coordinates only; prefer Forward for world code. */
	public static LegacyForward(): FVec3 {
		return new FVec3( 0, 0, -1 );
	}

	public static Right(): FVec3 {
		return new FVec3( 1, 0, 0 );
	}

	public static FromTuple( tuple: Readonly<FVec3Tuple> ): FVec3 {
		return new FVec3( tuple[0], tuple[1], tuple[2] );
	}

	public ToTuple(): FVec3Tuple {
		return [this.X, this.Y, this.Z];
	}

	public Clone(): FVec3 {
		return new FVec3( this.X, this.Y, this.Z );
	}

	public Set( x: number, y: number, z: number ): this {
		this.X = x;
		this.Y = y;
		this.Z = z;
		return this;
	}

	public CopyFrom( other: FVec3 ): this {
		this.X = other.X;
		this.Y = other.Y;
		this.Z = other.Z;
		return this;
	}

	public Add( other: FVec3 ): FVec3 {
		return new FVec3( this.X + other.X, this.Y + other.Y, this.Z + other.Z );
	}

	public Sub( other: FVec3 ): FVec3 {
		return new FVec3( this.X - other.X, this.Y - other.Y, this.Z - other.Z );
	}

	public Mul( scalar: number ): FVec3 {
		return new FVec3( this.X * scalar, this.Y * scalar, this.Z * scalar );
	}

	public Negated(): FVec3 {
		return new FVec3( -this.X, -this.Y, -this.Z );
	}

	public AddInPlace( other: FVec3 ): this {
		this.X += other.X;
		this.Y += other.Y;
		this.Z += other.Z;
		return this;
	}

	public MulInPlace( scalar: number ): this {
		this.X *= scalar;
		this.Y *= scalar;
		this.Z *= scalar;
		return this;
	}

	public Dot( other: FVec3 ): number {
		return this.X * other.X + this.Y * other.Y + this.Z * other.Z;
	}

	public Cross( other: FVec3 ): FVec3 {
		return new FVec3(
			this.Y * other.Z - this.Z * other.Y,
			this.Z * other.X - this.X * other.Z,
			this.X * other.Y - this.Y * other.X,
		);
	}

	public LengthSq(): number {
		return this.X * this.X + this.Y * this.Y + this.Z * this.Z;
	}

	public Length(): number {
		return FMath.Sqrt( this.LengthSq() );
	}

	/**
	 * Zero vector in -> zero vector out (matches FMath.Normalized's behaviour
	 * closely enough for movement code).
	 */
	public Normalized(): FVec3 {
		const length = this.Length();

		return length > 1e-12
			? new FVec3( this.X / length, this.Y / length, this.Z / length )
			: new FVec3();
	}

	public NormalizeInPlace(): this {
		const length = this.Length();

		if ( length > 1e-12 ) {
			this.X /= length;
			this.Y /= length;
			this.Z /= length;
		}
		return this;
	}

	public Lerp( to: FVec3, t: number ): FVec3 {
		return new FVec3(
			this.X + ( to.X - this.X ) * t,
			this.Y + ( to.Y - this.Y ) * t,
			this.Z + ( to.Z - this.Z ) * t,
		);
	}

	public IsNearlyZero( epsilon: number = KindaSmallNumber ): boolean {
		return FMath.Abs( this.X ) < epsilon
			&& FMath.Abs( this.Y ) < epsilon
			&& FMath.Abs( this.Z ) < epsilon;
	}

	public DistanceTo( other: FVec3 ): number {
		return this.Sub( other ).Length();
	}

	public ToString(): string {
		return `(${
			this.X.toFixed( 2 )
		}, ${ this.Y.toFixed( 2 ) }, ${ this.Z.toFixed( 2 ) })`;
	}
}

/** @deprecated Use FVec3Tuple. */
export type { FVec3Tuple as Vec3Tuple };

/** @deprecated Use FVec3. */
export { FVec3 as Vec3 };
