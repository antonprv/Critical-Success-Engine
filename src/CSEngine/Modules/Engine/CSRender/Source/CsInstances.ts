// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	Color,
	DynamicDrawUsage,
	InstancedBufferAttribute,
	InstancedMesh,
	Matrix4,
	SRGBColorSpace,
	type BufferGeometry,
	type Camera,
	type Material,
	type Object3D,
	type Scene,
} from "three/webgpu";
import { ExtractPlanes, FrustumFloats, Outside } from "./InstanceCull";
import type { GpuInstanceUpload } from "./GpuInstanceUpload";
import type { MeshArena, MeshSpan } from "./MeshArena";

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

	private _tableSlots: Uint32Array | null = null;

	private _gpuOrder = new Uint32Array( 0 );

	private _slotBase: { value: number; } | null = null;

	private readonly _materialIndex: number = 0;

	private readonly _radius: number;

	private readonly _centreX: number;

	private readonly _centreY: number;

	private readonly _centreZ: number;

	/** Local draw order; entity-addressed pools translate it to GPU row IDs. */
	private _order = new Uint32Array( 0 );

	private _kept = new Uint32Array( 0 );

	private _seen = new Uint32Array( 0 );

	private _keptCount = 0;

	private _seenCount = 0;

	private _drawIds: InstancedBufferAttribute | null = null;

	private readonly _planes = new Float32Array( FrustumFloats );

	private readonly _clip = new Matrix4();

	private _view: Camera | null = null;

	/** The attribute currently holds `_kept`, not the frustum list. */
	private _showingKept = true;

	private _listed = -1;

	/** The bundle must be recorded again: matrices or the two lists differ. */
	private _redraw = false;

	private _parent!: Object3D;

	public constructor(
		private readonly _scene: Scene,
		private readonly _geometry: BufferGeometry,
		private readonly _material: Material,
		private _capacity = 16,
		private readonly _upload: GpuInstanceUpload | null = null,
		parent: Object3D | null = null,
		entitySlots = false,
	) {
		this._parent = parent ?? _scene;
		this._mesh = this.MakeInternal( _capacity );
		try {
			this._poses = new Float64Array( _capacity * PoseStride );
			if ( _upload && !_geometry.boundingSphere ) {
				_geometry.computeBoundingSphere();
			}
			const sphere = _geometry.boundingSphere;

			this._radius = sphere?.radius ?? 0;
			this._centreX = sphere?.center.x ?? 0;
			this._centreY = sphere?.center.y ?? 0;
			this._centreZ = sphere?.center.z ?? 0;
			if ( _upload ) {
				if ( entitySlots ) {
					this._tableSlots = new Uint32Array( _capacity );
					this._gpuOrder = new Uint32Array( _capacity );
				}
				const claimed = _upload.Claim(
					entitySlots ? 0 : _capacity, entitySlots,
				);

				this._materialIndex = _upload.TakeMaterial( _material, this );
				this._base = claimed.Base;
				this._slotBase = _upload.SlotBase( claimed.Base );
				if ( "positionNode" in this._material ) {
					this._order = new Uint32Array( _capacity );
					this._kept = new Uint32Array( _capacity );
					this._seen = new Uint32Array( _capacity );
					this._drawIds = new InstancedBufferAttribute(
						entitySlots ? this._gpuOrder : this._order, 1,
					);
					this._drawIds.setUsage( DynamicDrawUsage );
					this.HookInternal( this._mesh );
					this.AttachDrawInternal();
				}
			}
		} catch ( error ) {
			// Construction may fail after taking a material lease or adding the
			// mesh. No caller can dispose a constructor that did not return.
			_upload?.FreeMaterial( this );
			this._parent.remove( this._mesh );
			this._mesh.dispose();
			this._drawIds?.dispose();
			throw error;
		}
	}

	/** The mesh that draws them (it is replaced when the pool grows). */
	public get Mesh(): InstancedMesh {
		return this._mesh;
	}

	public get Count(): number {
		return this._ids.length;
	}

	/** The engine's render slot is the GPU row, independent of this pool. */
	public get EntitySlots(): boolean {
		return this._tableSlots !== null;
	}

	/** Scene-local borrowed-material identity; zero without an upload. */
	public get MaterialIndex(): number {
		return this._materialIndex;
	}

	private TableSlotInternal( slot: number ): number {
		return this._tableSlots?.[slot] ?? this._base + slot;
	}

	/** Matrices or a split cull list changed since the last settle. */
	public get Redraw(): boolean {
		return this._redraw;
	}

	/** Mesh id in the frame's draw key. The registry assigns it. */
	public DrawMesh = 0;

	private _span: MeshSpan | null = null;

	/** This pool's range in the shared mesh buffer, once adopted. */
	public get Span(): MeshSpan | null {
		return this._span;
	}

	/** Copies the geometry into the arena. Once per pool. */
	public Adopt( arena: MeshArena ): void {
		if ( this._span === null ) {
			this._span = arena.Add( this._geometry );
		}
	}

	/**
	 * Writes the global table slots currently drawn, at `offset`.
	 * Returns how many were written.
	 */
	public CopySlots( target: Uint32Array, offset: number ): number {
		const count = this._drawIds && this._listed >= 0
			? this._listed
			: this._mesh.count;

		for ( let i = 0; i < count; i++ ) {
			const local = this._drawIds ? this._order[i]! : i;

			target[offset + i] = this.TableSlotInternal( local );
		}
		return count;
	}

	/** An entity's instance; its slot. */
	public Add(
		id: number,
		pose: readonly number[],
		color: Tuple3,
		renderSlot = -1,
	): number {
		const slot = this._ids.length;

		if ( this._tableSlots ) {
			this._upload!.TakeEntitySlot( renderSlot, this );
		}
		if ( slot === this._capacity ) {
			this.GrowInternal();
		}
		if ( this._tableSlots ) {
			this._tableSlots[slot] = renderSlot;
			this._listed = -1;
		} else {
			this._upload?.Table.Reset( this._base + slot );
		}
		this._ids.push( id );
		this._visible.push( true );
		this._colors.push( ...color );
		this.SetColor( slot, color );
		// written whatever the slot held before (a removed one's pose)
		this._poses.set( pose.slice( 0, PoseStride ), slot * PoseStride );
		this.WriteMatrixInternal( slot );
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
			this.WriteMatrixInternal( slot );
		}
	}

	public SetColor( slot: number, [ r, g, b ]: Tuple3 ): void {
		this._colors.splice( slot * 3, 3, r, g, b );
		if ( !this._drawIds ) {
			this._mesh.setColorAt(
				slot,
				this._color.setRGB( r, g, b, SRGBColorSpace ),
			);
		}
		this._colorsDirty = true;
		this._dirty = true;
		this.TouchInternal( slot );
	}

	/** A hidden instance is drawn at no size (its pose is kept). */
	public SetVisible( slot: number, visible: boolean ): void {
		if ( visible && !this._visible[slot] ) {
			this._upload?.Table.Reset( this.TableSlotInternal( slot ) );
		}
		this._visible[slot] = visible;
		if ( visible ) {
			this.WriteMatrixInternal( slot );
			return;
		}
		this._mesh.instanceMatrix.array.fill( 0, slot * 16, slot * 16 + 16 );
		this.ChangedInternal( slot );
	}

	/**
	 * Removes a slot: the last one moves in; its entity's id (null if none).
	 */
	public Remove( slot: number ): number | null {
		const last = this._ids.length - 1;
		const moved = slot === last ? null : this._ids[last]!;

		if ( this._tableSlots ) {
			this._upload!.FreeEntitySlot( this._tableSlots[slot]!, this );
			this._listed = -1;
		}
		if ( moved !== null ) {
			const matrices = this._mesh.instanceMatrix.array;

			if ( this._tableSlots ) {
				this._tableSlots[slot] = this._tableSlots[last]!;
			} else {
				this._upload?.Table.Relocate(
					this._base + last, this._base + slot, 1,
				);
			}
			this._ids[slot] = moved;
			this._visible[slot] = this._visible[last]!;
			this._poses.copyWithin(
				slot * PoseStride,
				last * PoseStride,
				last * PoseStride + PoseStride,
			);
			matrices.copyWithin( slot * 16, last * 16, last * 16 + 16 );
			this.ChangedInternal( slot );
			this.SetColor(
				slot,
				this._colors.slice( last * 3, last * 3 + 3 ) as Tuple3,
			);
		}
		this._ids.pop();
		if ( !this._tableSlots ) {
			this._upload?.Table.Reset( this._base + last );
		}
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
		if ( !this._drawIds ) {
			this._mesh.count = this._ids.length;
		}
		const matrices = this._mesh.instanceMatrix;

		// the slots that changed alone (all of them after a Grow: lo 0), in
		// the one range the attribute keeps (Make)
		if ( this._lo <= this._hi ) {
			this._range.start = this._lo * 16;
			this._range.count = ( this._hi - this._lo + 1 ) * 16;
			matrices.needsUpdate = true;
			this._redraw = true;
		}
		if ( this._colorsDirty && this._mesh.instanceColor ) {
			this._mesh.instanceColor.needsUpdate = true;
			this._redraw = true;
		}
		this.PublishTableInternal();
		this.FillKeptInternal();
		this._lo = Infinity;
		this._hi = -1;
		this._colorsDirty = false;
	}

	/** A slot's matrix changed: to the GPU at the next flush. */
	private ChangedInternal( slot: number ): void {
		this._lo = Math.min( this._lo, slot );
		this._hi = Math.max( this._hi, slot );
		this._dirty = true;
		this.TouchInternal( slot );
	}

	/** A slot's row in the shared table changed. */
	private TouchInternal( slot: number ): void {
		if ( !this._upload ) {
			return;
		}
		this._tLo = Math.min( this._tLo, slot );
		this._tHi = Math.max( this._tHi, slot );
	}

	/** A node material reads the table at the draw list's slot. */
	private AttachDrawInternal(): void {
		this._upload!.Attach(
			this._material as unknown as {
				positionNode: unknown;
				normalNode: unknown;
				colorNode: unknown;
			},
			this._slotBase!,
			this._drawIds,
		);
	}

	/** Copies the touched slots into the table and uploads the dirty span. */
	private PublishTableInternal(): void {
		const upload = this._upload;

		if ( !upload || this._tLo > this._tHi ) {
			return;
		}
		const last = Math.min( this._tHi, this._ids.length - 1 );

		for ( let slot = this._tLo; slot <= last; slot++ ) {
			this.WriteTableInternal( slot );
		}
		upload.Publish();
		this._tLo = Infinity;
		this._tHi = -1;
	}

	private WriteTableInternal( slot: number ): void {
		const upload = this._upload;
		const matrix = this._mesh.instanceMatrix.array;
		const at = slot * 16;
		const color = slot * 3;

		upload!.Table.Write(
			this.TableSlotInternal( slot ),
			matrix.subarray( at, at + 16 ),
			[
				this._colors[color]!,
				this._colors[color + 1]!,
				this._colors[color + 2]!,
			],
			this._materialIndex,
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
		this._upload?.FreeMaterial( this );
		if ( this._tableSlots ) {
			for ( let i = 0; i < this._ids.length; i++ ) {
				this._upload!.FreeEntitySlot( this._tableSlots[i]!, this );
			}
		}
		this._parent.remove( this._mesh );
		this._mesh.dispose();
		this._drawIds?.dispose();
		this._drawIds = null;
	}

	private MakeInternal( capacity: number ): InstancedMesh {
		const mesh = new InstancedMesh(
			this._geometry,
			this._material,
			capacity,
		);

		// as a whole it is everywhere: the GPU drops what is off screen
		mesh.frustumCulled = false;
		mesh.castShadow = mesh.receiveShadow = true;
		mesh.count = 0;
		if ( !this._upload || !( "positionNode" in this._material ) ) {
			mesh.setColorAt( 0, this._color.setRGB( 1, 1, 1 ) );
		}
		// one update range, changed in place: three.js clears the ranges
		// after each upload and adds an object per range - garbage a frame;
		// an upload happens only with needsUpdate, and Flush sets the range
		// whenever it sets that
		mesh.instanceMatrix.updateRanges = this._ranges;
		mesh.instanceMatrix.clearUpdateRanges = KeepRanges;
		this._parent.add( mesh );
		return mesh;
	}

	private readonly _range = { start: 0, count: 0 };

	private readonly _ranges = [ this._range ];

	/** Twice the room: a new mesh with the instances so far. */
	private GrowInternal(): void {
		const old = this._mesh;
		const poses = this._poses;

		this._capacity *= 2;
		this._mesh = this.MakeInternal( this._capacity );
		this._mesh.instanceMatrix.array.set( old.instanceMatrix.array );
		const colors = old.instanceColor;

		if ( colors ) {
			this._mesh.instanceColor!.array.set( colors.array );
		}
		this._poses = new Float64Array( this._capacity * PoseStride );
		this._poses.set( poses );
		this._parent.remove( old );
		old.dispose();
		// a new buffer: all of it to the GPU
		this._lo = 0;
		this._hi = this._capacity - 1;
		this._colorsDirty = true;
		this._dirty = true;
		if ( this._upload && this._slotBase ) {
			if ( this._tableSlots ) {
				const slots = new Uint32Array( this._capacity );

				slots.set( this._tableSlots );
				this._tableSlots = slots;
			} else {
				const claimed = this._upload.Claim( this._capacity );

				this._upload.Table.Relocate(
					this._base, claimed.Base, this._ids.length,
				);
				this._base = claimed.Base;
				this._slotBase.value = claimed.Base;
				if ( claimed.Replaced ) {
					this._material.needsUpdate = true;
				}
			}
			this.GrowListsInternal();
			this._tLo = 0;
			this._tHi = this._ids.length - 1;
		}
	}

	/**
	 * Camera-visible slots. A later draw of this camera uses that list; a
	 * shadow camera still draws every shown slot. No effect without the
	 * table draw list.
	 */
	public Cull( camera: Camera ): void {
		if ( !this._drawIds ) {
			return;
		}
		( camera as Camera & { updateProjectionMatrix(): void; } )
			.updateProjectionMatrix();
		camera.updateMatrixWorld();
		this._clip.multiplyMatrices(
			camera.projectionMatrix,
			camera.matrixWorldInverse,
		);
		ExtractPlanes( this._clip.elements, this._planes );
		const matrices = this._mesh.instanceMatrix.array;
		const lx = this._centreX;
		const ly = this._centreY;
		const lz = this._centreZ;
		let count = 0;

		for ( let i = 0; i < this._keptCount; i++ ) {
			const slot = this._kept[i]!;
			const at = slot * 16;
			const x = matrices[at]! * lx
				+ matrices[at + 4]! * ly
				+ matrices[at + 8]! * lz
				+ matrices[at + 12]!;
			const y = matrices[at + 1]! * lx
				+ matrices[at + 5]! * ly
				+ matrices[at + 9]! * lz
				+ matrices[at + 13]!;
			const z = matrices[at + 2]! * lx
				+ matrices[at + 6]! * ly
				+ matrices[at + 10]! * lz
				+ matrices[at + 14]!;

			if ( !Outside( this._planes, x, y, z, this._radius ) ) {
				this._seen[count] = slot;
				count++;
			}
		}
		this._seenCount = count;
		this._view = camera;
		const same = this.SameListInternal(
			this._seen,
			count,
			this._kept,
			this._keptCount,
		);

		if ( !same ) {
			this._redraw = true;
		}
	}

	/** Unchanged pools stay static so a recorded bundle can be replayed. */
	public Settle(): void {
		this._mesh.static = !this._redraw;
		this._redraw = false;
	}

	/** The draw list for this camera: culled, or every shown slot. */
	public Select( camera: Camera ): void {
		if ( !this._drawIds || this._view === null ) {
			return;
		}
		const kept = camera !== this._view;

		if ( kept === this._showingKept ) {
			return;
		}
		this.ShowInternal( kept ? this._kept : this._seen, kept
			? this._keptCount
			: this._seenCount, kept );
	}

	private HookInternal( mesh: InstancedMesh ): void {
		mesh.onBeforeRender = ( _renderer, _scene, camera ) => {
			this.Select( camera );
		};
	}

	private GrowListsInternal(): void {
		if ( !this._drawIds ) {
			return;
		}
		const order = new Uint32Array( this._capacity );
		const kept = new Uint32Array( this._capacity );
		const seen = new Uint32Array( this._capacity );

		order.set( this._order );
		kept.set( this._kept );
		seen.set( this._seen );
		this._order = order;
		this._kept = kept;
		this._seen = seen;
		// A renderer may already have allocated the old attribute's buffer.
		// A new array on that same attribute cannot resize its GPU allocation.
		const previous = this._drawIds;

		if ( this._tableSlots ) {
			const gpuOrder = new Uint32Array( this._capacity );

			gpuOrder.set( this._gpuOrder );
			this._gpuOrder = gpuOrder;
		}
		this._drawIds = new InstancedBufferAttribute(
			this._tableSlots ? this._gpuOrder : order, 1,
		);
		this._drawIds.setUsage( DynamicDrawUsage );
		this.AttachDrawInternal();
		this.HookInternal( this._mesh );
		previous.dispose();
		this._material.needsUpdate = true;
	}

	/** Shown slots, in slot order, become the draw until a cull. */
	private FillKeptInternal(): void {
		if ( !this._drawIds ) {
			return;
		}
		let count = 0;

		for ( let slot = 0; slot < this._ids.length; slot++ ) {
			if ( this._visible[slot] ) {
				this._kept[count] = slot;
				count++;
			}
		}
		this._keptCount = count;
		this._view = null;
		this.ShowInternal( this._kept, count, true );
	}

	private SameListInternal(
		left: Uint32Array,
		leftCount: number,
		right: Uint32Array,
		rightCount: number,
	): boolean {
		if ( leftCount !== rightCount ) {
			return false;
		}
		for ( let i = 0; i < leftCount; i++ ) {
			if ( left[i] !== right[i] ) {
				return false;
			}
		}
		return true;
	}

	private ShowInternal( source: Uint32Array, count: number, kept: boolean ): void {
		const draw = this._drawIds!;
		const same = kept === this._showingKept
			&& this.SameListInternal( this._order, this._listed, source, count );

		if ( same ) {
			return;
		}
		this._order.set( source.subarray( 0, count ) );
		if ( this._tableSlots ) {
			for ( let i = 0; i < count; i++ ) {
				this._gpuOrder[i] = this._tableSlots[source[i]!]!;
			}
		}
		draw.clearUpdateRanges();
		if ( count > 0 ) {
			draw.addUpdateRange( 0, count );
		}
		draw.needsUpdate = true;
		this._mesh.count = count;
		this._listed = count;
		this._showingKept = kept;
		this._redraw = true;
	}

	/** A slot's matrix from its pose: rotation, then position (scale 1). */
	private WriteMatrixInternal( slot: number ): void {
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
		this.ChangedInternal( slot );
	}
}
