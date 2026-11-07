// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	Color,
	InstancedMesh,
	Matrix4,
	MeshBasicNodeMaterial,
	PlaneGeometry,
	type Scene,
} from "three/webgpu";
import {
	Fn,
	cameraWorldMatrix,
	instanceColor,
	instanceMatrix,
	length,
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
	public Mesh: InstancedMesh;

	private readonly _material: MeshBasicNodeMaterial;

	private readonly _chunks = new Map<string, ChunkPoints>();

	private _capacity = 256;

	private _count = 0;

	public constructor( private readonly _scene: Scene ) {
		this._material = new MeshBasicNodeMaterial();
		this._material.positionNode = Billboard();
		this._material.colorNode = instanceColor;
		this.Mesh = this.Make( this._capacity );
	}

	/** Splats drawn now. */
	public get Count(): number {
		return this._count;
	}

	/** Replaces one chunk's splats (a rebuild of the same key). */
	public Set( chunk: SdfChunk ): void {
		this._chunks.set( chunk.Key, {
			Positions: chunk.Mesh.Positions,
			Ao: chunk.Mesh.Ao,
		} );
		this.Rebuild();
	}

	public Remove( key: string ): void {
		if ( this._chunks.delete( key ) ) {
			this.Rebuild();
		}
	}

	public Clear(): void {
		this._chunks.clear();
		this.Rebuild();
	}

	public Dispose(): void {
		this._scene.remove( this.Mesh );
		this.Mesh.geometry.dispose();
		this.Mesh.dispose();
		this._material.dispose();
	}

	private Make( capacity: number ): InstancedMesh {
		const mesh = new InstancedMesh(
			new PlaneGeometry( 1, 1 ),
			this._material,
			capacity,
		);

		mesh.count = 0;
		mesh.frustumCulled = false;
		mesh.userData["cseBody"] = false;
		mesh.visible = false;
		return mesh;
	}

	/** Writes every chunk into one instanced quad. */
	private Rebuild(): void {
		let count = 0;

		for ( const chunk of this._chunks.values() ) {
			count += chunk.Positions.length / 3;
		}
		if ( count > this._capacity ) {
			this._scene.remove( this.Mesh );
			this.Mesh.geometry.dispose();
			this.Mesh.dispose();
			this._capacity = Math.max( this._capacity * 2, count );
			this.Mesh = this.Make( this._capacity );
		}
		let at = 0;

		for ( const chunk of this._chunks.values() ) {
			const p = chunk.Positions;
			const size = SplatSize( p );

			for ( let i = 0; i < p.length; i += 3 ) {
				Place.makeScale( size, size, size );
				Place.setPosition( p[i]!, p[i + 1]!, p[i + 2]! );
				this.Mesh.setMatrixAt( at, Place );
				const shade = chunk.Ao[i / 3] ?? 1;

				Tint.setRGB( shade, shade, shade );
				this.Mesh.setColorAt( at, Tint );
				at++;
			}
		}
		this.Mesh.count = count;
		this._count = count;
		this.Mesh.instanceMatrix.needsUpdate = true;
		if ( this.Mesh.instanceColor ) {
			this.Mesh.instanceColor.needsUpdate = true;
		}
		this.Mesh.visible = count > 0;
		if ( count > 0 && !this.Mesh.parent ) {
			this._scene.add( this.Mesh );
		}
		if ( count === 0 ) {
			this._scene.remove( this.Mesh );
		}
		if ( count > 0 ) {
			this.Mesh.computeBoundingSphere();
		}
	}
}

interface ChunkPoints {
	Positions: Float32Array;
	Ao: Float32Array;
}

const Place = new Matrix4();

const Tint = new Color();

/** Distance between the first two vertices, or a small default. */
function SplatSize( positions: Float32Array ): number {
	if ( positions.length < 6 ) {
		return 0.2;
	}
	const dx = positions[3]! - positions[0]!;
	const dy = positions[4]! - positions[1]!;
	const dz = positions[5]! - positions[2]!;
	const gap = Math.hypot( dx, dy, dz );

	return gap > 1e-4 ? gap * 1.3 : 0.2;
}

/** A camera-facing quad at the instance origin, scaled by its matrix. */
function Billboard(): unknown {
	return Fn( () => {
		const local = positionGeometry;
		const center = instanceMatrix.mul( vec4( 0, 0, 0, 1 ) );
		const span = length( instanceMatrix.mul( vec4( 1, 0, 0, 0 ) ).xyz );
		const right = cameraWorldMatrix.mul( vec4( local.x, 0, 0, 0 ) );
		const up = cameraWorldMatrix.mul( vec4( 0, local.y, 0, 0 ) );

		return center.add( right.mul( span ) ).add( up.mul( span ) );
	} )();
}
