// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	Color,
	InstancedMesh,
	SRGBColorSpace,
	type BufferGeometry,
	type Material,
	type Scene,
} from "three/webgpu";
import type { GpuInstanceUpload } from "./GpuInstanceUpload";

type Tuple3 = [number, number, number];

/** What the pool knows of an instance (for tests and tools). */
export interface CsInstanceInfo {
	Position: Tuple3;
	Rotation: [number, number, number, number];
	Color: Tuple3;
	Visible: boolean;
}

const PoseStride = 7;

/** The ranges an instance mesh's matrices keep (Make): never cleared. */
function KeepRanges(): void {
}

/**
 * Many entities of one shape drawn as one mesh (an InstancedMesh): each with
 * its own pose and colour (sRGB, as the engine gives colours), shown or not.
 * One draw call and no scene object per entity. Slots are dense: a removed
 * instance's slot takes the last one. Poses are written straight into the
 * matrices, nothing allocated per entity or frame; what changed goes to the
 * GPU once, at Flush.
 */
export class CsInstances {
	private _mesh: InstancedMesh;

	private _poses: Float64Array;

	private readonly _colors: number[] = [];

	private readonly _visible: boolean[] = [];

	private readonly _ids: number[] = [];

	private _dirty = false;

	/**
	 * The slots whose matrices changed since the last flush (lo > hi: none):
	 * only they go to the GPU, not the whole buffer.
	 */
	private _lo = Infinity;

	private _hi = -1;

	/** Whether the colours changed since the last flush. */
	private _colorsDirty = false;

	private readonly _color = new Color();

	/** Slots of the shared table this pool owns (lo > hi: none). */
	private _tLo = Infinity;

	private _tHi = -1;

	private _base = 0;

	private _slotBase: { value: number; } | null = null;

	private readonly _radius: number;

	public constructor(
		private readonly _scene: Scene,
		private readonly _geometry: BufferGeometry,
		private readonly _material: Material,
		private _capacity = 16,
		private readonly _upload: GpuInstanceUpload | null = null,
	) {
		this._mesh = this.Make( _capacity );
		this._poses = new Float64Array( _capacity * PoseStride );
		if ( _upload && !_geometry.boundingSphere ) {
			_geometry.computeBoundingSphere();
		}
		this._radius = _geometry.boundingSphere?.radius ?? 0;
		if ( _upload ) {
			const claimed = _upload.Claim( _capacity );

			this._base = claimed.Base;
			this._slotBase = _upload.SlotBase( claimed.Base );
			this.AttachDraw();
		}
	}

	/** The mesh that draws them (it is replaced when the pool grows). */
	public get Mesh(): InstancedMesh {
		return this._mesh;
	}

	public get Count(): number {
		return this._ids.length;
	}

	/** An entity's instance; its slot. */
	public Add( id: number, pose: readonly number[], color: Tuple3 ): number {
		const slot = this._ids.length;

		if ( slot === this._capacity ) {
			this.Grow();
		}
		this._ids.push( id );
		this._visible.push( true );
		this._colors.push( ...color );
		this.SetColor( slot, color );
		// written whatever the slot held before (a removed one's pose)
		this._poses.set( pose.slice( 0, PoseStride ), slot * PoseStride );
		this.WriteMatrix( slot );
		return slot;
	}

	public SetPose(
		slot: number,
		px: number, py: number, pz: number,
		qx: number, qy: number, qz: number, qw: number,
	): void {
		const p = this._poses;
		const at = slot * PoseStride;

		// where it was: nothing to write, nothing to send
		if ( p[at] === px && p[at + 1] === py && p[at + 2] === pz
			&& p[at + 3] === qx && p[at + 4] === qy && p[at + 5] === qz
			&& p[at + 6] === qw ) {
			return;
		}
		p[at] = px;
		p[at + 1] = py;
		p[at + 2] = pz;
		p[at + 3] = qx;
		p[at + 4] = qy;
		p[at + 5] = qz;
		p[at + 6] = qw;
		if ( this._visible[slot] ) {
			this.WriteMatrix( slot );
		}
	}

	public SetColor( slot: number, [ r, g, b ]: Tuple3 ): void {
		this._colors.splice( slot * 3, 3, r, g, b );
		this._mesh.setColorAt(
			slot,
			this._color.setRGB( r, g, b, SRGBColorSpace ),
		);
		this._colorsDirty = true;
		this._dirty = true;
		this.Touch( slot );
	}

	/** A hidden instance is drawn at no size (its pose is kept). */
	public SetVisible( slot: number, visible: boolean ): void {
		this._visible[slot] = visible;
		if ( visible ) {
			this.WriteMatrix( slot );
			return;
		}
		this._mesh.instanceMatrix.array.fill( 0, slot * 16, slot * 16 + 16 );
		this.Changed( slot );
	}

	/**
	 * Removes a slot: the last one moves in; its entity's id (null if none).
	 */
	public Remove( slot: number ): number | null {
		const last = this._ids.length - 1;
		const moved = slot === last ? null : this._ids[last]!;

		if ( moved !== null ) {
			const matrices = this._mesh.instanceMatrix.array;

			this._ids[slot] = moved;
			this._visible[slot] = this._visible[last]!;
			this._poses.copyWithin(
				slot * PoseStride,
				last * PoseStride,
				last * PoseStride + PoseStride,
			);
			matrices.copyWithin( slot * 16, last * 16, last * 16 + 16 );
			this.Changed( slot );
			this.SetColor(
				slot,
				this._colors.slice( last * 3, last * 3 + 3 ) as Tuple3,
			);
		}
		this._ids.pop();
		this._visible.pop();
		this._colors.length = last * 3;
		this._mesh.count = this._ids.length;
		this._dirty = true;
		return moved;
	}

	/** What changed, to the GPU (once a frame, before drawing). */
	public Flush(): void {
		if ( !this._dirty ) {
			return;
		}
		this._dirty = false;
		this._mesh.count = this._ids.length;
		const matrices = this._mesh.instanceMatrix;

		// the slots that changed alone (all of them after a Grow: lo 0), in
		// the one range the attribute keeps (Make)
		if ( this._lo <= this._hi ) {
			this._range.start = this._lo * 16;
			this._range.count = ( this._hi - this._lo + 1 ) * 16;
			matrices.needsUpdate = true;
		}
		if ( this._colorsDirty ) {
			this._mesh.instanceColor!.needsUpdate = true;
		}
		this.PublishTable();
		this._lo = Infinity;
		this._hi = -1;
		this._colorsDirty = false;
	}

	/** A slot's matrix changed: to the GPU at the next flush. */
	private Changed( slot: number ): void {
		this._lo = Math.min( this._lo, slot );
		this._hi = Math.max( this._hi, slot );
		this._dirty = true;
		this.Touch( slot );
	}

	/** A slot's row in the shared table changed. */
	private Touch( slot: number ): void {
		if ( !this._upload ) {
			return;
		}
		this._tLo = Math.min( this._tLo, slot );
		this._tHi = Math.max( this._tHi, slot );
	}

	/** A node material reads the table for its position. */
	private AttachDraw(): void {
		if ( !( "positionNode" in this._material ) ) {
			return;
		}
		this._upload!.Attach(
			this._material as { positionNode: unknown; },
			this._slotBase!,
		);
	}

	/** Copies the touched slots into the table and uploads the dirty span. */
	private PublishTable(): void {
		const upload = this._upload;

		if ( !upload || this._tLo > this._tHi ) {
			return;
		}
		const last = Math.min( this._tHi, this._ids.length - 1 );

		for ( let slot = this._tLo; slot <= last; slot++ ) {
			this.WriteTable( slot );
		}
		upload.Publish();
		this._tLo = Infinity;
		this._tHi = -1;
	}

	private WriteTable( slot: number ): void {
		const upload = this._upload;
		const matrix = this._mesh.instanceMatrix.array;
		const at = slot * 16;
		const color = slot * 3;

		upload!.Table.Write(
			this._base + slot,
			matrix.subarray( at, at + 16 ),
			[
				this._colors[color]!,
				this._colors[color + 1]!,
				this._colors[color + 2]!,
			],
			0,
			this._radius,
		);
	}

	public Describe( slot: number ): CsInstanceInfo {
		const p = this._poses.subarray(
			slot * PoseStride,
			slot * PoseStride + PoseStride,
		);

		return {
			Position: [ p[0]!, p[1]!, p[2]! ],
			Rotation: [ p[3]!, p[4]!, p[5]!, p[6]! ],
			Color: this._colors.slice( slot * 3, slot * 3 + 3 ) as Tuple3,
			Visible: this._visible[slot]!,
		};
	}

	/**
	 * Takes the mesh out of the scene (the geometry and material are the
	 * owner's).
	 */
	public Dispose(): void {
		this._scene.remove( this._mesh );
		this._mesh.dispose();
	}

	private Make( capacity: number ): InstancedMesh {
		const mesh = new InstancedMesh(
			this._geometry,
			this._material,
			capacity,
		);

		// as a whole it is everywhere: the GPU drops what is off screen
		mesh.frustumCulled = false;
		mesh.castShadow = mesh.receiveShadow = true;
		mesh.count = 0;
		mesh.setColorAt( 0, this._color.setRGB( 1, 1, 1 ) );
		// one update range, changed in place: three.js clears the ranges
		// after each upload and adds an object per range - garbage a frame;
		// an upload happens only with needsUpdate, and Flush sets the range
		// whenever it sets that
		mesh.instanceMatrix.updateRanges = this._ranges;
		mesh.instanceMatrix.clearUpdateRanges = KeepRanges;
		this._scene.add( mesh );
		return mesh;
	}

	private readonly _range = { start: 0, count: 0 };

	private readonly _ranges = [ this._range ];

	/** Twice the room: a new mesh with the instances so far. */
	private Grow(): void {
		const old = this._mesh;
		const poses = this._poses;

		this._capacity *= 2;
		this._mesh = this.Make( this._capacity );
		this._mesh.instanceMatrix.array.set( old.instanceMatrix.array );
		this._mesh.instanceColor!.array.set( old.instanceColor!.array );
		this._poses = new Float64Array( this._capacity * PoseStride );
		this._poses.set( poses );
		this._scene.remove( old );
		old.dispose();
		// a new buffer: all of it to the GPU
		this._lo = 0;
		this._hi = this._capacity - 1;
		this._colorsDirty = true;
		this._dirty = true;
		if ( this._upload && this._slotBase ) {
			const claimed = this._upload.Claim( this._capacity );

			this._base = claimed.Base;
			this._slotBase.value = claimed.Base;
			if ( claimed.Replaced ) {
				this._material.needsUpdate = true;
			}
			this._tLo = 0;
			this._tHi = this._ids.length - 1;
		}
	}

	/** A slot's matrix from its pose: rotation, then position (scale 1). */
	private WriteMatrix( slot: number ): void {
		const p = this._poses;
		const at = slot * PoseStride;
		const x = p[at + 3]!;
		const y = p[at + 4]!;
		const z = p[at + 5]!;
		const w = p[at + 6]!;
		const m = this._mesh.instanceMatrix.array;
		const o = slot * 16;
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

		m[o] = 1 - ( yy + zz );
		m[o + 1] = xy + wz;
		m[o + 2] = xz - wy;
		m[o + 3] = 0;
		m[o + 4] = xy - wz;
		m[o + 5] = 1 - ( xx + zz );
		m[o + 6] = yz + wx;
		m[o + 7] = 0;
		m[o + 8] = xz + wy;
		m[o + 9] = yz - wx;
		m[o + 10] = 1 - ( xx + yy );
		m[o + 11] = 0;
		m[o + 12] = p[at]!;
		m[o + 13] = p[at + 1]!;
		m[o + 14] = p[at + 2]!;
		m[o + 15] = 1;
		this.Changed( slot );
	}
}
