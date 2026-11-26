// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { MeshSpan } from "./MeshArena";

/** GL_TRIANGLES. */
const Triangles = 4;

/** GL_UNSIGNED_INT. Index offsets are byte offsets into that buffer. */
const UnsignedInt = 5125;

/**
 * What a WebGL2 context needs to draw every span in one call.
 * Without the extension, the same list is one draw per span.
 */
export interface MultiDrawApi {
	multiDrawElementsInstancedWEBGL?(
		mode: number,
		counts: Int32Array,
		countsOffset: number,
		type: number,
		offsets: Int32Array,
		offsetsOffset: number,
		instanceCounts: Int32Array,
		instanceCountsOffset: number,
		drawCount: number,
	): void;
	drawElementsInstanced?(
		mode: number,
		count: number,
		type: number,
		offset: number,
		instanceCount: number,
	): void;
	multiDrawElementsInstancedBaseVertexBaseInstanceWEBGL?(
		mode: number,
		counts: Int32Array,
		countsOffset: number,
		type: number,
		offsets: Int32Array,
		offsetsOffset: number,
		instanceCounts: Int32Array,
		instanceCountsOffset: number,
		baseVertices: Int32Array,
		baseVerticesOffset: number,
		baseInstances: Int32Array,
		baseInstancesOffset: number,
		drawCount: number,
	): void;
}

/**
 * The frame's draws of one pipeline: index ranges in one buffer,
 * plus how many instances each range has.
 */
export class MultiDrawList {
	private _counts = new Int32Array( 16 );

	private _offsets = new Int32Array( 16 );

	private _instances = new Int32Array( 16 );

	/** First instance in the shared instance buffer for each span. */
	private _bases = new Int32Array( 16 );

	private _baseVertices = new Int32Array( 16 );

	private _count = 0;

	private _baseSum = 0;

	public get Count(): number {
		return this._count;
	}

	public get Counts(): Int32Array {
		return this._counts;
	}

	public get Offsets(): Int32Array {
		return this._offsets;
	}

	public get Bases(): Int32Array {
		return this._bases;
	}

	/** Instances across every span. Also the next base. */
	public get InstanceTotal(): number {
		return this._baseSum;
	}

	public Clear(): void {
		this._count = 0;
		this._baseSum = 0;
	}

	public Push( span: MeshSpan, instances: number ): void {
		if ( instances <= 0 || span.IndexCount <= 0 ) {
			return;
		}
		this.EnsureInternal( this._count + 1 );
		const at = this._count;

		this._counts[at] = span.IndexCount;
		this._offsets[at] = span.IndexStart * 4;
		this._instances[at] = instances;
		this._bases[at] = this._baseSum;
		this._baseSum += instances;
		this._count = at + 1;
	}

	/** One extension call, or one draw per span when it is missing. */
	public Issue( api: MultiDrawApi ): void {
		const count = this._count;

		if ( count === 0 ) {
			return;
		}
		const based = api.multiDrawElementsInstancedBaseVertexBaseInstanceWEBGL;

		if ( based ) {
			based.call(
				api,
				Triangles,
				this._counts,
				0,
				UnsignedInt,
				this._offsets,
				0,
				this._instances,
				0,
				this._baseVertices,
				0,
				this._bases,
				0,
				count,
			);
			return;
		}
		const multi = api.multiDrawElementsInstancedWEBGL;

		if ( multi ) {
			multi.call(
				api,
				Triangles,
				this._counts,
				0,
				UnsignedInt,
				this._offsets,
				0,
				this._instances,
				0,
				count,
			);
			return;
		}
		const draw = api.drawElementsInstanced;

		if ( !draw ) {
			return;
		}
		for ( let i = 0; i < count; i++ ) {
			draw.call(
				api,
				Triangles,
				this._counts[i]!,
				UnsignedInt,
				this._offsets[i]!,
				this._instances[i]!,
			);
		}
	}

	private EnsureInternal( needed: number ): void {
		if ( needed <= this._counts.length ) {
			return;
		}
		let size = this._counts.length;

		while ( size < needed ) {
			size *= 2;
		}
		const counts = new Int32Array( size );
		const offsets = new Int32Array( size );
		const instances = new Int32Array( size );

		counts.set( this._counts );
		offsets.set( this._offsets );
		instances.set( this._instances );
		const bases = new Int32Array( size );
		const baseVertices = new Int32Array( size );

		bases.set( this._bases );
		this._counts = counts;
		this._offsets = offsets;
		this._instances = instances;
		this._bases = bases;
		this._baseVertices = baseVertices;
	}

	/**
	 * WebGPU: one indexed draw per span. `firstInstance` selects that
	 * span's rows in the shared instance buffer. Indices already contain
	 * the vertex base, so `baseVertex` is 0.
	 */
	public DrawIndexed( pass: {
		drawIndexed(
			indexCount: number,
			instanceCount: number,
			firstIndex: number,
			baseVertex: number,
			firstInstance: number,
		): void;
	} ): void {
		const count = this._count;

		for ( let i = 0; i < count; i++ ) {
			pass.drawIndexed(
				this._counts[i]!,
				this._instances[i]!,
				this._offsets[i]! / 4,
				0,
				this._bases[i]!,
			);
		}
	}
}
