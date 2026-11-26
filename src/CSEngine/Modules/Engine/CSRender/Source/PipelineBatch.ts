// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	BufferGeometry,
	DynamicDrawUsage,
	Float32BufferAttribute,
	InstancedBufferAttribute,
	InstancedMesh,
	Uint32BufferAttribute,
	type BufferAttribute,
	type Camera,
	type Object3D,
} from "three/webgpu";
import type { CsBackend } from "./Backend";
import type { CsInstances } from "./CsInstances";
import { CsScene } from "./CsScene";
import type { GpuInstanceUpload } from "./GpuInstanceUpload";
import type { MeshArena } from "./MeshArena";
import type { MultiDrawList } from "./MultiDrawList";

/**
 * The combined draw is off. On WebGPU it submitted the triangles and then
 * skipped the pools, but the boxes did not appear (entities-10k, 2026-11-07).
 * Per-pool draws stay until those positions land.
 */
export function ShouldBatch( _backend: CsBackend ): boolean {
	return false;
}

/**
 * One mesh for the pooled primitives. WebGPU submits {@link Commands}
 * and skips the pools. The slot buffer is every pool's visible slots,
 * in queue order, so `firstInstance` selects a pool.
 */
export class PipelineBatch {
	public readonly Mesh: InstancedMesh;

	private _slots = new Uint32Array( 16 );

	private readonly _ids: InstancedBufferAttribute;

	private readonly _geometry = new BufferGeometry();

	private _arenaGeneration = -1;

	private _pools: CsInstances[] = [];

	private _poolCount = 0;

	public constructor(
		parent: Object3D,
		upload: GpuInstanceUpload,
		private readonly _arena: MeshArena,
		private readonly _commands: MultiDrawList,
		material = CsScene.Lit(),
	) {
		this._ids = new InstancedBufferAttribute( this._slots, 1 );
		this._ids.setUsage( DynamicDrawUsage );
		this.Mesh = new InstancedMesh( this._geometry, material, 16 );
		this.Mesh.frustumCulled = false;
		this.Mesh.castShadow = true;
		this.Mesh.receiveShadow = true;
		this.Mesh.renderOrder = 100000;
		this.Mesh.count = 1;
		this.Mesh.visible = true;
		( this.Mesh.userData as { cseMultiDraw?: MultiDrawList; } )
			.cseMultiDraw = _commands;
		upload.Attach(
			material as unknown as {
				positionNode: unknown;
				normalNode: unknown;
				colorNode: unknown;
			},
			upload.SlotBase( 0 ),
			this._ids,
		);
		this.Mesh.onBeforeRender = ( _renderer, _scene, camera ) => {
			this.Prepare( camera );
		};
		parent.add( this.Mesh );
	}

	public get Commands(): MultiDrawList {
		return this._commands;
	}

	/** The pools drawn this frame, in queue order. */
	public SetPools( pools: readonly CsInstances[], count: number ): void {
		if ( this._pools.length < count ) {
			this._pools = new Array( count );
		}
		for ( let i = 0; i < count; i++ ) {
			const pool = pools[i]!;

			this._pools[i] = pool;
		}
		this._poolCount = count;
	}

	/** Fills the slot buffer and the multi-draw for this camera. */
	public Prepare( camera: Camera ): void {
		let total = 0;

		this._commands.Clear();
		for ( let i = 0; i < this._poolCount; i++ ) {
			const pool = this._pools[i]!;
			const span = pool.Span;

			if ( !span ) {
				continue;
			}
			pool.Select( camera );
			this.GrowInternal( total + pool.Count );
			const written = pool.CopySlots( this._slots, total );

			if ( written > 0 ) {
				this._commands.Push( span, written );
				total += written;
			}
		}
		this.BindInternal();
		this._ids.clearUpdateRanges();
		if ( total > 0 ) {
			this._ids.addUpdateRange( 0, total );
		}
		this._ids.needsUpdate = true;
		this.Mesh.count = Math.max( total, 1 );
		this.Mesh.visible = true;
		const cover = total > 0;

		for ( let i = 0; i < this._poolCount; i++ ) {
			( this._pools[i]!.Mesh.userData as { cseCovered?: boolean; } )
				.cseCovered = cover;
		}
	}

	private GrowInternal( needed: number ): void {
		if ( needed <= this._slots.length ) {
			return;
		}
		let size = this._slots.length;

		while ( size < needed ) {
			size *= 2;
		}
		const next = new Uint32Array( size );

		next.set( this._slots );
		this._slots = next;
		this._ids.array = next;
		( this._ids as { count: number; } ).count = next.length;
		( this.Mesh.material as { needsUpdate: boolean; } ).needsUpdate
			= true;
	}

	/** The arena's arrays, once, and again when it grows. */
	private BindInternal(): void {
		if ( this._arenaGeneration === this._arena.Generation ) {
			return;
		}
		this._arenaGeneration = this._arena.Generation;
		this._geometry.setAttribute(
			"position",
			this.AttributeInternal( this._arena.Positions, 3 ),
		);
		this._geometry.setAttribute(
			"normal",
			this.AttributeInternal( this._arena.Normals, 3 ),
		);
		this._geometry.setIndex(
			this.AttributeInternal( this._arena.Indices, 1 ),
		);
	}

	private AttributeInternal(
		array: Float32Array | Uint32Array,
		item: number,
	): BufferAttribute {
		const Attribute = array instanceof Uint32Array
			? Uint32BufferAttribute
			: Float32BufferAttribute;

		return new Attribute( array, item );
	}
}
