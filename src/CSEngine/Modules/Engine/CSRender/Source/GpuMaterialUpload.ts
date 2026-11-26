// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { DataTexture, FloatType, RGBAFormat, StorageBufferAttribute,
	type Material } from "three/webgpu";
import * as Tsl from "three/tsl";
import type { GpuMaterialRegistry } from "./GpuMaterialRegistry";

/** Surface scalars/clearcoat, then linear emissive RGB/coat roughness. */
export const GpuMaterialFloats = 8;

type Node = {
	add( value: unknown ): Node;
	mul( value: unknown ): Node;
	element( value: unknown ): Node;
};
interface Storage extends Node {
	value: StorageBufferAttribute;
	bufferCount: number;
	toReadOnly(): Storage;
}
const T = Tsl as unknown as {
	int( value: unknown ): Node;
	ivec2( x: unknown, y: unknown ): Node;
	storage( value: unknown, type: string, count: number ): Storage;
	texture( value: DataTexture ): { value: DataTexture; };
	textureLoad( value: unknown, at: unknown ): Node;
};

/** Shared scene material scalars, indexed by the instance's material ID. */
export class GpuMaterialUpload {
	private _data = new Float32Array( 16 * GpuMaterialFloats );

	private readonly _known = new Set<number>();

	private readonly _row = new Float32Array( GpuMaterialFloats );

	private _lo = Infinity;

	private _hi = -1;

	private _attribute: StorageBufferAttribute | null = null;

	private _texture: DataTexture | null = null;

	private _storage: Storage | null = null;

	private _textureNode: { value: DataTexture; } | null = null;

	public constructor(
		public readonly Kind: "storage" | "texture",
		private readonly _registry: GpuMaterialRegistry,
	) {
		this.BindInternal();
	}

	public get Data(): Float32Array {
		return this._data;
	}

	public get Attribute(): StorageBufferAttribute | null {
		return this._attribute;
	}

	public get Texture(): DataTexture | null {
		return this._texture;
	}

	/** Mutable material fields do not increment Material.version. */
	public Publish(): boolean {
		for ( const index of this._known ) {
			if ( this._registry.Get( index ) === null ) {
				this._row.fill( 0 );
				this.WriteInternal( index );
				this._known.delete( index );
			}
		}
		this._registry.ForEach( this.Read );
		if ( this._hi < this._lo ) {
			return false;
		}
		this.BindInternal();
		const target = this._attribute ?? this._texture!;
		const factor = this._attribute ? GpuMaterialFloats : 1;
		const start = this._lo * factor;
		const end = ( this._hi + 1 ) * factor;
		const pending = target.updateRanges[0];

		if ( pending ) {
			const high = Math.max( pending.start + pending.count, end );

			pending.start = Math.min( pending.start, start );
			pending.count = high - pending.start;
		} else {
			target.addUpdateRange( start, end - start );
		}
		target.needsUpdate = true;
		this._lo = Infinity;
		this._hi = -1;
		return true;
	}

	/** Column0 is surface scalars; column1 is linear emissive RGB. */
	public ReadNode( index: unknown, column: number ): unknown {
		if ( this.Kind === "storage" ) {
			return this._storage!.element(
				T.int( index ).mul( 2 )
					.add( column ),
			);
		}
		return T.textureLoad(
			this._textureNode,
			T.ivec2( column, T.int( index ) ),
		);
	}

	public Dispose(): void {
		this._texture?.dispose();
		this._texture = null;
		this._attribute = null;
		this._storage = null;
		this._textureNode = null;
		this._known.clear();
	}

	private readonly Read = ( material: Material, index: number ): void => {
		const m = material as Material & {
			roughness?: number;
			metalness?: number;
			clearcoat?: number;
			clearcoatRoughness?: number;
			emissive?: { r: number; g: number; b: number; };
			emissiveIntensity?: number;
		};
		const intensity = m.emissiveIntensity ?? 1;

		this._row[0] = m.opacity;
		this._row[1] = m.roughness ?? 1;
		this._row[2] = m.metalness ?? 0;
		this._row[3] = m.clearcoat ?? 0;
		this._row[4] = ( m.emissive?.r ?? 0 ) * intensity;
		this._row[5] = ( m.emissive?.g ?? 0 ) * intensity;
		this._row[6] = ( m.emissive?.b ?? 0 ) * intensity;
		this._row[7] = m.clearcoatRoughness ?? 0;
		this._known.add( index );
		this.WriteInternal( index );
	};

	private WriteInternal( index: number ): void {
		const base = index * GpuMaterialFloats;

		if ( base >= this._data.length ) {
			let size = this._data.length;

			while ( size <= base ) {
				size *= 2;
			}
			const data = new Float32Array( size );

			data.set( this._data );
			this._data = data;
			this._lo = Math.min( this._lo, index );
			this._hi = Math.max( this._hi, index );
		}
		for ( let i = 0; i < GpuMaterialFloats; i++ ) {
			if ( this._data[base + i] !== this._row[i] ) {
				this._data[base + i] = this._row[i]!;
				this._lo = Math.min( this._lo, index );
				this._hi = Math.max( this._hi, index );
			}
		}
	}

	private BindInternal(): void {
		if ( this.Kind === "storage" ) {
			if ( this._attribute?.array === this._data ) {
				return;
			}
			this._attribute = new StorageBufferAttribute( this._data, 4 );
			if ( this._storage ) {
				this._storage.value = this._attribute;
				this._storage.bufferCount = this._attribute.count;
			} else {
				this._storage = T.storage( this._attribute, "vec4",
					this._attribute.count ).toReadOnly();
			}
			return;
		}
		if ( this._texture?.image.data === this._data ) {
			return;
		}
		this._texture?.dispose();
		this._texture = new DataTexture( this._data, 2,
			this._data.length / GpuMaterialFloats, RGBAFormat, FloatType );
		this._texture.needsUpdate = true;
		if ( this._textureNode ) {
			this._textureNode.value = this._texture;
		} else {
			this._textureNode = T.texture( this._texture );
		}
	}
}
