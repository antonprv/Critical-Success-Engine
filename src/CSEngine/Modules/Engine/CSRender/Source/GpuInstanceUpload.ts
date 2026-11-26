// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	DataTexture,
	FloatType,
	RGBAFormat,
	StorageBufferAttribute,
	type BufferGeometry,
	type Material,
} from "three/webgpu";
import * as Tsl from "three/tsl";
import type { CsBackend } from "./Backend";
import {
	GpuInstanceFloats,
	GpuInstanceTable,
	type GpuInstanceDirty,
} from "./GpuInstanceTable";
import { GpuMaterialRegistry } from "./GpuMaterialRegistry";
import { GpuMaterialUpload } from "./GpuMaterialUpload";

/** One slot is this many vec4s: 40 floats. */
export const GpuInstanceVec4s = GpuInstanceFloats / 4;

/** WebGPU reads a storage buffer. WebGL2 reads a float data texture. */
export type GpuInstanceKind = "storage" | "texture";

/** What a draw uploads, and whether the GPU resource was replaced. */
export interface GpuInstanceUploadResult {
	Dirty: GpuInstanceDirty;
	Replaced: boolean;
}

type NodeLike = {
	x: NodeLike;
	y: NodeLike;
	z: NodeLike;
	xyz: NodeLike;
	w: NodeLike;
	add( other: unknown ): NodeLike;
	assign( other: unknown ): NodeLike;
	mul( other: unknown ): NodeLike;
	element( index: unknown ): NodeLike;
	toReadOnly(): NodeLike;
};

interface StorageNode extends NodeLike {
	value: StorageBufferAttribute;
	bufferCount: number;
	toReadOnly(): StorageNode;
}

interface TextureNode extends NodeLike {
	value: DataTexture;
}

const T = Tsl as unknown as {
	Fn: ( body: ( builder: { geometry: BufferGeometry; } ) => unknown )
	=> () => unknown;
	instancedBufferAttribute: ( value: unknown, type: string ) => NodeLike;
	int: ( value: unknown ) => NodeLike;
	ivec2: ( x: unknown, y: unknown ) => NodeLike;
	mat4: ( ...columns: unknown[] ) => NodeLike;
	normalGeometry: NodeLike;
	normalLocal: NodeLike;
	tangentGeometry: NodeLike;
	tangentLocal: NodeLike;
	positionGeometry: NodeLike;
	sRGBTransferEOTF: ( color: unknown ) => unknown;
	storage: ( value: unknown, type: string, count: number ) => StorageNode;
	texture: ( value: DataTexture ) => TextureNode;
	textureLoad: ( texture: unknown, index: unknown ) => NodeLike;
	transformNormal: ( normal: unknown, matrix: unknown ) => unknown;
	uniform: ( value: number ) => { value: number; };
	vec3: ( value: unknown ) => unknown;
	vec4: ( ...values: unknown[] ) => NodeLike;
};

/**
 * Storage on WebGPU, a data texture on WebGL2. WebGL1 callers retain the
 * matrix path: the table's draw-id varyings need GLSL ES 3.00.
 */
export function InstanceUploadKind( backend: CsBackend ): GpuInstanceKind {
	return backend === "WebGPU" ? "storage" : "texture";
}

/** Retain all pools' changes until the backend consumes them at a draw. */
function KeepUploadRange(
	target: {
		updateRanges: { start: number; count: number; }[];
		addUpdateRange( start: number, count: number ): void;
	},
	start: number,
	count: number,
): void {
	const pending = target.updateRanges[0];

	if ( pending ) {
		const end = Math.max( pending.start + pending.count, start + count );

		pending.start = Math.min( pending.start, start );
		pending.count = end - pending.start;
	} else {
		target.addUpdateRange( start, count );
	}
}

/**
 * The instance table on the GPU. A pool claims a run of slots, writes them,
 * and {@link GpuInstanceUpload.Publish} sends only the dirty span. The draw
 * reads the current matrix from that resource.
 */
export class GpuInstanceUpload {
	public readonly Table: GpuInstanceTable;

	public readonly Kind: GpuInstanceKind;

	public readonly Materials: GpuMaterialRegistry;

	public readonly MaterialUpload: GpuMaterialUpload;

	private readonly _ownsMaterialUpload: boolean;

	private readonly _surfaceNodes = new WeakMap<
		object,
		Map<string, unknown>
	>();

	private readonly _materialOwners = new Map<object, {
		Index: number;
		Token: object;
	}>();

	private _high = 0;

	private _entitySlots = false;

	private readonly _owners = new Map<number, object>();

	private _pooled: GpuInstanceUpload | null = null;

	private _attribute: StorageBufferAttribute | null = null;

	private _texture: DataTexture | null = null;

	/** Cached shaders retain these nodes when another pool grows the table. */
	private _storage: StorageNode | null = null;

	private _textureNode: TextureNode | null = null;

	public constructor(
		kind: GpuInstanceKind,
		table = new GpuInstanceTable(),
		materials = new GpuMaterialRegistry(),
		materialUpload?: GpuMaterialUpload,
	) {
		this.Kind = kind;
		this.Table = table;
		this.Materials = materials;
		this._ownsMaterialUpload = materialUpload === undefined;
		this.MaterialUpload = materialUpload
			?? new GpuMaterialUpload( kind, materials );
	}

	/** The storage buffer, once the table has been claimed. */
	public get Attribute(): StorageBufferAttribute | null {
		return this._attribute;
	}

	/** The data texture, once the table has been claimed. */
	public get Texture(): DataTexture | null {
		return this._texture;
	}

	/**
	 * The next `count` slots. The table grows to hold them; a new array
	 * replaces the GPU resource.
	 * Entity addressing claims zero here and reserves individual rows instead.
	 */
	public Claim(
		count: number,
		entitySlots = false,
	): { Base: number; Replaced: boolean; } {
		if ( entitySlots ) {
			if ( count !== 0 || this._high !== 0 ) {
				throw new Error( "Entity slots cannot share pooled ranges." );
			}
			this._entitySlots = true;
		} else if ( this._entitySlots && count > 0 ) {
			throw new Error( "Pooled ranges cannot share entity slots." );
		}
		const base = this._high;

		this._high += count;
		if ( count > 0 ) {
			this.Table.Ensure( this._high - 1 );
		}
		return { Base: base, Replaced: this.BindInternal() };
	}

	/** An isolated table for callers without an engine render slot. */
	public get Pooled(): GpuInstanceUpload {
		this._pooled ??= new GpuInstanceUpload(
			this.Kind, undefined, this.Materials, this.MaterialUpload,
		);
		return this._pooled;
	}

	/** One cached material identity per pool, shared across scene tables. */
	public TakeMaterial( material: Material, owner: object ): number {
		const lease = this._materialOwners.get( owner );

		if ( lease !== undefined ) {
			if ( this.Materials.Get( lease.Index ) !== material ) {
				throw new Error( "The pool already has another material." );
			}
			return lease.Index;
		}
		// Tables may share an owner object; their leases remain independent.
		const token = {};
		const index = this.Materials.Acquire( material, token );

		this._materialOwners.set( owner, { Index: index, Token: token } );
		return index;
	}

	public FreeMaterial( owner: object ): void {
		const lease = this._materialOwners.get( owner );

		if ( lease !== undefined ) {
			this.Materials.Release( lease.Index, lease.Token );
			this._materialOwners.delete( owner );
		}
	}

	/**
	 * Claims a stable render-slot row. Ownership changes only at spawn/remove.
	 */
	public TakeEntitySlot( slot: number, owner: object ): void {
		if ( !Number.isInteger( slot ) || slot < 0 || slot >= 0xffffffff ) {
			throw new RangeError(
				"A render slot must be a nonnegative uint32.",
			);
		}
		if ( this._owners.has( slot ) ) {
			throw new Error( "The render slot already has an instance." );
		}
		this.Claim( 0, true );
		this.Table.Reset( slot );
		this._owners.set( slot, owner );
	}

	/** A stale pool must not release a newer occupant's row. */
	public FreeEntitySlot( slot: number, owner: object ): void {
		if ( this._owners.get( slot ) === owner ) {
			this._owners.delete( slot );
			this.Table.Reset( slot );
		}
	}

	/**
	 * All tables used by this scene retain the same completed-frame boundary.
	 */
	public AdvanceFrame(): void {
		this.Table.AdvanceFrame();
		this._pooled?.AdvanceFrame();
	}

	/**
	 * Sends {@link GpuInstanceTable.Dirty} and clears it. Nothing to send
	 * leaves the GPU resource alone.
	 */
	public Publish(): GpuInstanceUploadResult | null {
		this.MaterialUpload.Publish();
		this._pooled?.Publish();
		const dirty = this.Table.Dirty();

		if ( !dirty ) {
			return null;
		}
		const replaced = this.BindInternal();

		if ( this._attribute ) {
			KeepUploadRange( this._attribute, dirty.Start, dirty.Count );
			this._attribute.needsUpdate = true;
		}
		if ( this._texture ) {
			const row = dirty.Start / GpuInstanceFloats;
			const rows = dirty.Count / GpuInstanceFloats;

			KeepUploadRange( this._texture, row, rows );
			this._texture.needsUpdate = true;
		}
		this.Table.ClearDirty();
		return { Dirty: dirty, Replaced: replaced };
	}

	/** A uniform holding this pool's first slot. */
	public SlotBase( base: number ): { value: number; } {
		return T.uniform( base );
	}

	/**
	 * Position, normal and colour come from the table at the draw list's
	 * slot. The list is `0 .. count` until a cull compacts it. Shared resource
	 * nodes keep compiled bindings current when another pool grows the table.
	 */
	public Attach(
		material: {
			positionNode: unknown;
			normalNode: unknown;
			colorNode: unknown;
		},
		slotBase: { value: number; },
		drawIds: unknown,
	): void {
		const base = slotBase as unknown as NodeLike;
		const slot = (): NodeLike => base.add(
			T.instancedBufferAttribute( drawIds, "uint" ),
		);
		const matrix = (): NodeLike => this.MatrixInternal( slot() );

		// These root draws use world-space table matrices. normalNode expects
		// view space, so supply the normal before the stock normal/map
		// pipeline. This also leaves caller-defined view-space normal nodes
		// intact.
		material.positionNode = T.Fn( builder => {
			const transform = matrix();

			T.normalLocal.assign( T.transformNormal(
				T.normalGeometry, transform,
			) );
			// Authored tangent frames must follow the same entity rotation.
			// Geometry without tangents keeps the stock derivative frame.
			if ( builder.geometry.hasAttribute( "tangent" ) ) {
				T.tangentLocal.assign( transform.mul(
					T.vec4( T.tangentGeometry.xyz, 0 ),
				).xyz );
			}
			return transform.mul( T.positionGeometry );
		} )();
		material.colorNode = T.Fn( () => T.sRGBTransferEOTF(
			T.vec3( this.ColorInternal( slot() ) ),
		) )();
		this.AttachSurfaceInternal( material, slot );
	}

	private AttachSurfaceInternal( material: object, slot: () => NodeLike ): void {
		const surface = material as Record<string, unknown>;
		let previous = this._surfaceNodes.get( material );

		if ( !previous ) {
			previous = new Map();
			this._surfaceNodes.set( material, previous );
		}
		const fields = [
			[ "opacityNode", "alphaMap", 0, "x" ],
			[ "roughnessNode", "roughnessMap", 0, "y" ],
			[ "metalnessNode", "metalnessMap", 0, "z" ],
			[ "emissiveNode", "emissiveMap", 1, "rgb" ],
			[ "clearcoatNode", "clearcoatMap", 0, "w" ],
			[ "clearcoatRoughnessNode", "clearcoatRoughnessMap", 1, "w" ],
		] as const;

		for ( const [ field, map, column, component ] of fields ) {
			if ( !( field in surface ) || surface[map]
				|| ( surface[field] != null
					&& surface[field] !== previous.get( field ) ) ) {
				continue;
			}
			const node = T.Fn( () => {
				const id = this.MaterialIdInternal( slot() ).x;
				const value = this.MaterialUpload.ReadNode(
					id,
					column,
				) as NodeLike;

				return component === "rgb" ? T.vec3( value ) : value[component];
			} )();

			surface[field] = node;
			previous.set( field, node );
		}
	}

	public Dispose(): void {
		this._pooled?.Dispose();
		this._pooled = null;
		for ( const owner of this._materialOwners.keys() ) {
			this.FreeMaterial( owner );
		}
		if ( this._ownsMaterialUpload ) {
			this.MaterialUpload.Dispose();
		}
		this._owners.clear();
		this._texture?.dispose();
		this._texture = null;
		this._attribute = null;
		this._storage = null;
		this._textureNode = null;
	}

	/** The current matrix: four vec4 columns at the slot. */
	private MatrixInternal( slot: NodeLike ): NodeLike {
		if ( this.Kind === "storage" ) {
			const table = this._storage!;
			const base = T.int( slot ).mul( GpuInstanceVec4s );

			return T.mat4(
				table.element( base ),
				table.element( base.add( 1 ) ),
				table.element( base.add( 2 ) ),
				table.element( base.add( 3 ) ),
			);
		}
		const y = T.int( slot );
		const column = ( x: number ): NodeLike => T.textureLoad(
			this._textureNode,
			T.ivec2( x, y ),
		);

		return T.mat4( column( 0 ), column( 1 ), column( 2 ), column( 3 ) );
	}

	/** The identity at float36, used to index shared material parameters. */
	private MaterialIdInternal( slot: NodeLike ): NodeLike {
		if ( this.Kind === "storage" ) {
			return this._storage!.element(
				T.int( slot ).mul( GpuInstanceVec4s )
					.add( 9 ),
			);
		}
		return T.textureLoad( this._textureNode, T.ivec2( 9, T.int( slot ) ) );
	}

	/** RGB at floats 32..34, one vec4 past the two matrices. */
	private ColorInternal( slot: NodeLike ): NodeLike {
		if ( this.Kind === "storage" ) {
			const table = this._storage!;
			const index = T.int( slot ).mul( GpuInstanceVec4s )
				.add( 8 );

			return table.element( index );
		}
		return T.textureLoad(
			this._textureNode,
			T.ivec2( 8, T.int( slot ) ),
		);
	}

	/** Points the GPU resource at the table's current array. */
	private BindInternal(): boolean {
		const data = this.Table.Data;

		if ( this.Kind === "storage" ) {
			if ( this._attribute?.array === data ) {
				return false;
			}
			const replaced = this._attribute !== null;

			this._attribute = new StorageBufferAttribute( data, 4 );
			if ( this._storage ) {
				// Existing NodeStorageBuffer bindings read this value live.
				this._storage.value = this._attribute;
				this._storage.bufferCount = this._attribute.count;
			} else {
				this._storage = T.storage( this._attribute, "vec4",
					this._attribute.count ).toReadOnly();
			}
			return replaced;
		}
		if ( this._texture?.image.data === data ) {
			return false;
		}
		const replaced = this._texture !== null;

		this._texture?.dispose();
		this._texture = new DataTexture(
			data,
			GpuInstanceVec4s,
			this.Table.Capacity,
			RGBAFormat,
			FloatType,
		);
		this._texture.needsUpdate = true;
		if ( this._textureNode ) {
			// textureLoad clones keep a reference to this shared base node.
			this._textureNode.value = this._texture;
		} else {
			this._textureNode = T.texture( this._texture );
		}
		return replaced;
	}
}
