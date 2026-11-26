// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	InstancedBufferAttribute,
	InstancedBufferGeometry,
	Mesh,
	MeshBasicNodeMaterial,
	PlaneGeometry,
	type Object3D,
} from "three/webgpu";
import {
	Fn,
	attribute,
	cameraWorldMatrix,
	positionGeometry,
	vec4,
} from "three/tsl";
import type { SdfChunk } from "../Mesh/MeshChunks";

/**
 * Far and fractal chunks as camera-facing splats, one per surface vertex.
 * WebGPU points are a single pixel, so each splat is a small quad. The size
 * is the gap to the next vertex, so the cloud covers the cell it came from.
 */
export class CsSdfPointCloud {
	/**
	 * One quad, drawn once per splat: centre and size in `cseSplat`, shade in
	 * `cseShade` (instanced attributes).
	 */
	public Mesh: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>;

	private readonly _material: MeshBasicNodeMaterial;

	private readonly _chunks = new Map<string, number>();

	private readonly _slots: Uint32Array[] = [];

	private readonly _free: number[] = [];

	private _owners = new Uint32Array( 256 );

	private _vertices = new Uint32Array( 256 );

	private _capacity = 256;

	private _count = 0;

	private _shown = true;

	public constructor( private readonly _scene: Object3D ) {
		this._material = new MeshBasicNodeMaterial();
		this._material.positionNode = Billboard();
		this._material.colorNode = attribute( "cseShade", "vec3" );
		this.Mesh = this.MakeInternal( this._capacity );
	}

	/** Splats drawn now. */
	public get Count(): number {
		return this._count;
	}

	/** Replaces one chunk's splats (a rebuild of the same key). */
	public Set( chunk: SdfChunk, colors?: Float32Array ): void {
		this.SetBuffer( chunk.Key, chunk.Mesh.Positions, chunk.Mesh.Ao, colors,
			SplatSize( chunk.Mesh.Positions, chunk.Mesh.Indices ) );
	}

	/** Loading can hold the cloud even as chunks arrive or grow its buffer. */
	public Show( visible: boolean ): void {
		this._shown = visible;
		this.Mesh.visible = visible && this._count > 0;
	}

	/** Replaces only one chunk's splats in the dense cloud. */
	public SetBuffer(
		key: string,
		positions: Float32Array,
		ao: Float32Array,
		colors?: Float32Array,
		size = 0.2,
	): void {
		this.Remove( key );
		const count = positions.length / 3;

		this.GrowInternal( this._count + count );
		const id = this._free.pop() ?? this._slots.length;
		const slots = new Uint32Array( count );

		this._slots[id] = slots;
		this._chunks.set( key, id );
		const geometry = this.Mesh.geometry;
		const splats = geometry.getAttribute(
			"cseSplat",
		) as InstancedBufferAttribute;
		const shades = geometry.getAttribute(
			"cseShade",
		) as InstancedBufferAttribute;
		const start = this._count;

		for ( let vertex = 0; vertex < count; vertex++ ) {
			const at = this._count++;
			const i = vertex * 3;
			const shade = ao[vertex] ?? 1;

			slots[vertex] = at;
			this._owners[at] = id;
			this._vertices[at] = vertex;
			splats.setXYZW(
				at,
				positions[i]!,
				positions[i + 1]!,
				positions[i + 2]!,
				size,
			);
			shades.setXYZ( at, colors?.[i] ?? shade,
				colors?.[i + 1] ?? shade, colors?.[i + 2] ?? shade );
		}
		this.ChangedInternal( start, this._count );
	}

	public Remove( key: string ): void {
		const id = this._chunks.get( key );

		if ( id === undefined ) {
			return;
		}
		const geometry = this.Mesh.geometry;
		const splats = geometry.getAttribute(
			"cseSplat",
		) as InstancedBufferAttribute;
		const shades = geometry.getAttribute(
			"cseShade",
		) as InstancedBufferAttribute;
		let start = this._count;
		let end = 0;

		// Fill each hole from the tail. A moved point may belong to this
		// same chunk: its reverse slot is updated before the next removal.
		for ( const at of this._slots[id]! ) {
			const last = --this._count;

			if ( at !== last ) {
				splats.copyAt( at, splats, last );
				shades.copyAt( at, shades, last );
				const owner = this._owners[last]!;
				const vertex = this._vertices[last]!;

				this._owners[at] = owner;
				this._vertices[at] = vertex;
				this._slots[owner]![vertex] = at;
				start = Math.min( start, at );
				end = Math.max( end, at + 1 );
			}
		}
		this._chunks.delete( key );
		this._slots[id] = new Uint32Array();
		this._free.push( id );
		this.ChangedInternal( start, end );
	}

	public Clear(): void {
		this._chunks.clear();
		this._slots.length = 0;
		this._free.length = 0;
		this._count = 0;
		this.ChangedInternal( 0, 0 );
	}

	public Dispose(): void {
		this._scene.remove( this.Mesh );
		this.Mesh.geometry.dispose();
		this.Mesh.dispatchEvent( { type: "dispose" } );
		this._material.dispose();
	}

	private MakeInternal( capacity: number ): Mesh<
		InstancedBufferGeometry,
		MeshBasicNodeMaterial
	> {
		const quad = new PlaneGeometry( 1, 1 );
		const geometry = new InstancedBufferGeometry();

		geometry.setIndex( quad.index );
		geometry.setAttribute( "position", quad.getAttribute( "position" ) );
		geometry.setAttribute(
			"cseSplat",
			new InstancedBufferAttribute( new Float32Array( capacity * 4 ), 4 ),
		);
		geometry.setAttribute(
			"cseShade",
			new InstancedBufferAttribute( new Float32Array( capacity * 3 ), 3 ),
		);
		geometry.instanceCount = 0;
		const mesh = new Mesh( geometry, this._material );

		mesh.frustumCulled = false;
		mesh.userData[ "cseBody" ] = false;
		mesh.visible = false;
		return mesh;
	}

	/** Only a capacity increase copies the existing cloud. */
	private GrowInternal( count: number ): void {
		if ( count <= this._capacity ) {
			return;
		}
		const old = this.Mesh;

		this._capacity = Math.max( this._capacity * 2, count );
		this.Mesh = this.MakeInternal( this._capacity );
		for ( const name of [ "cseSplat", "cseShade" ] ) {
			const next = this.Mesh.geometry.getAttribute(
				name,
			) as InstancedBufferAttribute;
			const previous = old.geometry.getAttribute(
				name,
			) as InstancedBufferAttribute;

			next.array.set( previous.array );
		}
		const owners = new Uint32Array( this._capacity );
		const vertices = new Uint32Array( this._capacity );

		owners.set( this._owners );
		vertices.set( this._vertices );
		this._owners = owners;
		this._vertices = vertices;
		this._scene.remove( old );
		old.geometry.dispose();
		old.dispatchEvent( { type: "dispose" } );
	}

	/**
	 * Merge writes not yet uploaded, keeping one bounded range per attribute.
	 */
	private ChangedInternal( start: number, end: number ): void {
		const geometry = this.Mesh.geometry;

		if ( end > start ) {
			for ( const name of [ "cseSplat", "cseShade" ] ) {
				const attribute = geometry.getAttribute(
					name,
				) as InstancedBufferAttribute;
				let from = start * attribute.itemSize;
				let to = end * attribute.itemSize;
				const pending = attribute.updateRanges[0];

				if ( pending ) {
					from = Math.min( from, pending.start );
					to = Math.max( to, pending.start + pending.count );
				}
				attribute.clearUpdateRanges();
				attribute.addUpdateRange( from, to - from );
				attribute.needsUpdate = true;
			}
		}
		geometry.instanceCount = this._count;
		this.Mesh.visible = this._shown && this._count > 0;
		if ( this._count > 0 && !this.Mesh.parent ) {
			this._scene.add( this.Mesh );
		}
		if ( this._count === 0 ) {
			this._scene.remove( this.Mesh );
		}
	}
}

/** Mean shortest triangle edge: independent of vertex storage order. */
export function SplatSize(
	positions: Float32Array,
	indices: Uint16Array,
): number {
	let sum = 0;
	let count = 0;

	for ( let i = 0; i < indices.length; i += 3 ) {
		let shortest = Number.POSITIVE_INFINITY;

		for ( let edge = 0; edge < 3; edge++ ) {
			const a = indices[i + edge]! * 3;
			const b = indices[i + ( edge + 1 ) % 3]! * 3;
			const gap = Math.hypot(
				positions[a]! - positions[b]!,
				positions[a + 1]! - positions[b + 1]!,
				positions[a + 2]! - positions[b + 2]!,
			);

			if ( gap > 1e-4 ) {
				shortest = Math.min( shortest, gap );
			}
		}
		if ( Number.isFinite( shortest ) ) {
			sum += shortest;
			count++;
		}
	}

	return count > 0 ? sum / count * 1.3 : 0.2;
}

/** A camera-facing quad at the splat's centre, as wide as its size. */
function Billboard() {
	return Fn( () => {
		const splat = attribute( "cseSplat", "vec4" );
		const local = positionGeometry;
		const right = cameraWorldMatrix.mul( vec4( local.x, 0, 0, 0 ) ).xyz;
		const up = cameraWorldMatrix.mul( vec4( 0, local.y, 0, 0 ) ).xyz;

		return splat.xyz.add( right.mul( splat.w ) ).add( up.mul( splat.w ) );
	} )();
}
