// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	InstancedBufferAttribute,
	InstancedBufferGeometry,
	Mesh,
	MeshBasicNodeMaterial,
	PlaneGeometry,
	type Scene,
} from "three/webgpu";
import {
	Fn,
	attribute,
	cameraWorldMatrix,
	positionGeometry,
	vec3,
	vec4,
} from "three/tsl";
import type { SdfChunk } from "../Mesh/MeshChunks";

/**
 * Far and fractal chunks as camera-facing splats, one per surface vertex.
 * WebGPU points are a single pixel, so each splat is a small quad. The size
 * is the gap to the next vertex, so the cloud covers the cell it came from.
 */
export class CsSdfPointCloud {
	/** One quad, drawn once per splat: centre and size in `cseSplat`, shade in `cseShade` (instanced attributes). */
	public Mesh: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>;

	private readonly _material: MeshBasicNodeMaterial;

	private readonly _chunks = new Map<string, ChunkPoints>();

	private _capacity = 256;

	private _count = 0;

	public constructor( private readonly _scene: Scene ) {
		this._material = new MeshBasicNodeMaterial();
		this._material.positionNode = Billboard();
		this._material.colorNode = vec3( attribute( "cseShade", "float" ) );
		this.Mesh = this.Make( this._capacity );
	}

	/** Splats drawn now. */
	public get Count(): number {
		return this._count;
	}

	/** Replaces one chunk's splats (a rebuild of the same key). */
	public Set( chunk: SdfChunk ): void {
		this.SetBuffer( chunk.Key, chunk.Mesh.Positions, chunk.Mesh.Ao );
	}

	/** Replaces one cloud's splats and rebuilds the quad once. */
	public SetBuffer(
		key: string,
		positions: Float32Array,
		ao: Float32Array,
	): void {
		this._chunks.set( key, { Positions: positions, Ao: ao } );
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
		this._material.dispose();
	}

	private Make( capacity: number ): Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial> {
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
			new InstancedBufferAttribute( new Float32Array( capacity ), 1 ),
		);
		geometry.instanceCount = 0;
		const mesh = new Mesh( geometry, this._material );

		mesh.frustumCulled = false;
		mesh.userData[ "cseBody" ] = false;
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
			this._capacity = Math.max( this._capacity * 2, count );
			this.Mesh = this.Make( this._capacity );
		}
		const geometry = this.Mesh.geometry;
		const splats = geometry.getAttribute( "cseSplat" ) as InstancedBufferAttribute;
		const shades = geometry.getAttribute( "cseShade" ) as InstancedBufferAttribute;
		let at = 0;

		for ( const chunk of this._chunks.values() ) {
			const p = chunk.Positions;
			const size = SplatSize( p );

			for ( let i = 0; i < p.length; i += 3 ) {
				splats.setXYZW( at, p[i]!, p[i + 1]!, p[i + 2]!, size );
				shades.setX( at, chunk.Ao[i / 3] ?? 1 );
				at++;
			}
		}
		geometry.instanceCount = count;
		this._count = count;
		splats.needsUpdate = true;
		shades.needsUpdate = true;
		this.Mesh.visible = count > 0;
		if ( count > 0 && !this.Mesh.parent ) {
			this._scene.add( this.Mesh );
		}
		if ( count === 0 ) {
			this._scene.remove( this.Mesh );
		}
	}
}

interface ChunkPoints {
	Positions: Float32Array;
	Ao: Float32Array;
}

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

/** A camera-facing quad at the splat's centre, as wide as its size. */
function Billboard(): unknown {
	return Fn( () => {
		const splat = attribute( "cseSplat", "vec4" );
		const local = positionGeometry;
		const right = cameraWorldMatrix.mul( vec4( local.x, 0, 0, 0 ) ).xyz;
		const up = cameraWorldMatrix.mul( vec4( 0, local.y, 0, 0 ) ).xyz;

		return splat.xyz.add( right.mul( splat.w ) ).add( up.mul( splat.w ) );
	} )();
}
