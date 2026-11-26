// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { BufferGeometry } from "three/webgpu";

/** One mesh in the arena. Indices already include the vertex base. */
export interface MeshSpan {
	VertexBase: number;
	VertexCount: number;
	IndexStart: number;
	IndexCount: number;
}

/**
 * Positions, normals and indices of many meshes in three growing arrays.
 * A multi-draw binds each array once and draws each span.
 */
export class MeshArena {
	private _positions = new Float32Array( 16 * 3 );

	private _normals = new Float32Array( 16 * 3 );

	private _indices = new Uint32Array( 16 );

	private _vertices = 0;

	private _indexCount = 0;

	private _generation = 0;

	/** Bumps when the arrays are replaced. Meshes rebind then. */
	public get Generation(): number {
		return this._generation;
	}

	public get Positions(): Float32Array {
		return this._positions;
	}

	public get Normals(): Float32Array {
		return this._normals;
	}

	public get Indices(): Uint32Array {
		return this._indices;
	}

	public get VertexCount(): number {
		return this._vertices;
	}

	/** Copies the geometry in. A missing index becomes 0, 1, 2, … */
	public Add( geometry: BufferGeometry ): MeshSpan {
		const position = geometry.getAttribute( "position" );
		const count = position ? position.count : 0;
		const source = geometry.getIndex();
		const indices = source ? source.count : count;
		const vertexBase = this._vertices;
		const indexStart = this._indexCount;

		this.EnsureInternal( count, indices );
		const normal = geometry.getAttribute( "normal" );

		for ( let i = 0; i < count; i++ ) {
			const at = ( vertexBase + i ) * 3;

			this._positions[at] = position!.getX( i );
			this._positions[at + 1] = position!.getY( i );
			this._positions[at + 2] = position!.getZ( i );
			this._normals[at] = normal ? normal.getX( i ) : 0;
			this._normals[at + 1] = normal ? normal.getY( i ) : 0;
			this._normals[at + 2] = normal ? normal.getZ( i ) : 0;
		}
		for ( let i = 0; i < indices; i++ ) {
			const local = source ? source.getX( i ) : i;

			this._indices[indexStart + i] = vertexBase + local;
		}
		this._vertices += count;
		this._indexCount += indices;
		return {
			VertexBase: vertexBase,
			VertexCount: count,
			IndexStart: indexStart,
			IndexCount: indices,
		};
	}

	private EnsureInternal( vertices: number, indices: number ): void {
		const vertexNeed = ( this._vertices + vertices ) * 3;
		const indexNeed = this._indexCount + indices;

		if ( vertexNeed > this._positions.length ) {
			let size = this._positions.length;

			while ( size < vertexNeed ) {
				size *= 2;
			}
			const positions = new Float32Array( size );
			const normals = new Float32Array( size );

			positions.set( this._positions );
			normals.set( this._normals );
			this._positions = positions;
			this._normals = normals;
			this._generation++;
		}
		if ( indexNeed > this._indices.length ) {
			let size = this._indices.length;

			while ( size < indexNeed ) {
				size *= 2;
			}
			const next = new Uint32Array( size );

			next.set( this._indices );
			this._indices = next;
			this._generation++;
		}
	}
}
