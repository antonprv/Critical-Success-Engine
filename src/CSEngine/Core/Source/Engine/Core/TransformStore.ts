// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FQuat } from "../Math/Quat";
import { FVec3 } from "../Math/Vec3";
import { CSPoseHistoryStore } from "./PoseHistoryStore";

/** Doubles a pose takes in the store: position (3), rotation (4). */
export const PoseStride = 7;

/** Where a view points: an array that may be replaced (the store grows). */
interface FPoseArrays {
	Poses: Float64Array;
}

/**
 * The entities' poses in dense arrays, a slot each (docs/soa-design.md): what
 * goes over every renderable every frame reads them in a row, not object by
 * object. A slot is reused after its entity is gone; the arrays grow by
 * doubling (the views read `Poses` anew each time).
 */
export class CSTransformStore implements FPoseArrays {
	/** Compact history slots only for transforms that receive physics poses. */
	public readonly History = new CSPoseHistoryStore();

	/** [x, y, z, qx, qy, qz, qw] in Blender axes. */
	public Poses = new Float64Array( 64 * PoseStride );

	/** The pose a slot's renderable was last sent the renderer (NaN: none). */
	public Sent = new Float64Array( 64 * PoseStride ).fill( NaN );

	/**
	 * 1: the slot's pose is drawn from physics poses (Transform.Interpolates):
	 * read by HistorySlots; 0: as it is in Poses.
	 */
	public Interpolated = new Uint8Array( 64 );

	/** Its compact history slot, or -1 before a first physics pose. */
	public HistorySlots = new Int32Array( 64 ).fill( -1 );

	/**
	 * 1: a kinematic body. Position is drawn from the physics timeline;
	 * rotation stays the script's, so a spinner is not left on the pose
	 * the body had when the step was recorded.
	 */
	public ScriptRotation = new Uint8Array( 64 );

	/** Cold transitions only; no callback for an unchanged physics pose. */
	public OnInterpolationChanged: ( ( slot: number ) => void ) | null = null;

	public SetInterpolated( slot: number, value: number ): void {
		if ( this.Interpolated[slot] !== value ) {
			this.Interpolated[slot] = value;
			this.OnInterpolationChanged?.( slot );
		}
	}

	private readonly _free: number[] = [];

	private _next = 0;

	/** Slots taken (the high-water mark). */
	public get Used(): number {
		return this._next;
	}

	/** A slot for a new entity: at the origin, not turned, never sent. */
	public Take(): number {
		const slot = this._free.length > 0 ? this._free.pop()! : this._next++;
		const at = slot * PoseStride;

		if ( at + PoseStride > this.Poses.length ) {
			this.GrowInternal();
		}
		this.Poses.fill( 0, at, at + 6 );
		this.Poses[at + 6] = 1;
		this.Sent.fill( NaN, at, at + PoseStride );
		this.Interpolated[slot] = 0;
		this.HistorySlots[slot] = -1;
		this.ScriptRotation[slot] = 0;
		return slot;
	}

	/** A slot back (its entity is gone). */
	public Release( slot: number ): void {
		this.SetInterpolated( slot, 0 );
		this.HistorySlots[slot] = -1;
		this._free.push( slot );
	}

	private GrowInternal(): void {
		const poses = new Float64Array( this.Poses.length * 2 );
		const sent = new Float64Array( this.Sent.length * 2 ).fill( NaN );
		const interpolated = new Uint8Array( this.Interpolated.length * 2 );
		const histories = new Int32Array( this.HistorySlots.length * 2 )
			.fill( -1 );
		const scriptRotation = new Uint8Array( this.ScriptRotation.length * 2 );

		poses.set( this.Poses );
		sent.set( this.Sent );
		interpolated.set( this.Interpolated );
		histories.set( this.HistorySlots );
		scriptRotation.set( this.ScriptRotation );
		this.Poses = poses;
		this.Sent = sent;
		this.Interpolated = interpolated;
		this.HistorySlots = histories;
		this.ScriptRotation = scriptRotation;
	}
}

/**
 * Where a view writes while its class's constructor runs (Vec3's and Quat's
 * set their fields before the view knows its store), and a detached view's
 * values live: a pose of its own.
 */
function OwnPose(): FPoseArrays {
	return { Poses: new Float64Array( PoseStride ) };
}

const Constructing = OwnPose();

/**
 * A Vec3 that is three numbers of a store (a transform's position): every
 * Vec3 method works on it, writing through to the store.
 */
export class CSTransformVectorProxy extends FVec3 {
	declare private _arrays: FPoseArrays;

	declare private _at: number;

	public constructor( arrays: FPoseArrays, at: number, legacy = false ) {
		super();
		this._arrays = arrays;
		this._at = at;
		this.bUsesLegacyAxes = legacy;
	}

	declare private bUsesLegacyAxes: boolean;

	/**
	 * Rebind a shared coordinate view after its entity releases a dense slot.
	 */
	public Rebind( arrays: FPoseArrays, at: number ): void {
		this._arrays = arrays;
		this._at = at;
	}

	/** Holds its own numbers from now on (its slot went to another entity). */
	public Detach(): void {
		const own = OwnPose();

		own.Poses[0] = this.X;
		own.Poses[1] = this.Y;
		own.Poses[2] = this.Z;
		this._arrays = own;
		this._at = 0;
		this.bUsesLegacyAxes = false;
	}
}

/** A Quat that is four numbers of a store (a transform's rotation). */
export class CSTransformQuaternionProxy extends FQuat {
	declare private _arrays: FPoseArrays;

	declare private _at: number;

	public constructor( arrays: FPoseArrays, at: number, legacy = false ) {
		super();
		this._arrays = arrays;
		this._at = at;
		this.bUsesLegacyAxes = legacy;
	}

	declare private bUsesLegacyAxes: boolean;

	/**
	 * Rebind a shared coordinate view after its entity releases a dense slot.
	 */
	public Rebind( arrays: FPoseArrays, at: number ): void {
		this._arrays = arrays;
		this._at = at;
	}

	/** Holds its own numbers from now on (its slot went to another entity). */
	public Detach(): void {
		const own = OwnPose();

		own.Poses[0] = this.X;
		own.Poses[1] = this.Y;
		own.Poses[2] = this.Z;
		own.Poses[3] = this.W;
		this._arrays = own;
		this._at = 0;
		this.bUsesLegacyAxes = false;
	}
}

/**
 * The numbers of a view: accessors on its class (X, Y, Z, W are fields of
 * Vec3 and Quat - TypeScript has no override of a field by an accessor), the
 * k-th reading the k-th number of its pose. Until the constructor gives it
 * its store, a view writes into a scratch pose (the base constructors write
 * X, Y, Z (W) first).
 */
function DefineNumbers( view: { prototype: object; }, names: string[] ): void {
	const numbers: PropertyDescriptorMap = {
		_arrays: { value: Constructing, writable: true },
		_at: { value: 0, writable: true },
		bUsesLegacyAxes: { value: false, writable: true },
	};
	type FPoseViewStorage = { _arrays: FPoseArrays; _at: number; bUsesLegacyAxes: boolean; };

	names.forEach( ( name, k ) => {
		numbers[name] = {
			get( this: FPoseViewStorage ): number {
				if ( this.bUsesLegacyAxes
					&& k === 1 ) {
					return this._arrays.Poses[this._at + 2]!;
				}
				if ( this.bUsesLegacyAxes && k === 2 ) {
					const y = this._arrays.Poses[this._at + 1]!;

					return y === 0 ? 0 : -y;
				}
				return this._arrays.Poses[this._at + k]!;
			},
			set( this: FPoseViewStorage, value: number ) {
				const component = this.bUsesLegacyAxes && ( k === 1 || k === 2 )
					? 3 - k
					: k;
				this._arrays.Poses[this._at + component] = this.bUsesLegacyAxes
					&& k === 2
					&& value !== 0 ? -value : value;
			},
			enumerable: true,
		};
	} );
	Object.defineProperties( view.prototype, numbers );
}

DefineNumbers( CSTransformVectorProxy, [ "X", "Y", "Z" ] );
DefineNumbers( CSTransformQuaternionProxy, [ "X", "Y", "Z", "W" ] );

/** @deprecated Use CSTransformStore. */
export { CSTransformStore as TransformStore };

/** @deprecated Use CSTransformVectorProxy. */
export { CSTransformVectorProxy as StoredVec3 };

/** @deprecated Use CSTransformQuaternionProxy. */
export { CSTransformQuaternionProxy as StoredQuat };
