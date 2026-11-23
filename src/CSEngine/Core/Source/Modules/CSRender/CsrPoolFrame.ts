// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	CsScene,
	DrawQueue,
	PipelineBatch,
	type CsInstances,
	type GpuInstanceUpload,
} from "@cse/render";

/** What changed in a pool, to the GPU. */
const FlushPool = ( pool: CsInstances ): void => pool.Flush();

/** Prepares the registered instance pools for the scene's draw. */
export class CsrPoolFrame {
	private readonly _cull = ( pool: CsInstances ): void => {
		pool.Cull( this._scene.Camera );
	};

	private readonly _queue = new DrawQueue();

	private _batch: PipelineBatch | null = null;

	private readonly _drawn: CsInstances[] = [];

	private _drawnCount = 0;

	private readonly _batchPools: CsInstances[] = [];

	private readonly _submit = ( pool: CsInstances ): void => {
		this._drawn[this._drawnCount] = pool;
		this._queue.Push( 1, pool.DrawMesh, 0, 0, false );
		this._drawnCount++;
	};

	private readonly _settle = ( pool: CsInstances ): void => {
		pool.Settle();
	};

	public constructor(
		private readonly _scene: CsScene,
		private readonly _upload: GpuInstanceUpload | null,
		pools: ReadonlyMap<string, CsInstances>,
		triangles: ReadonlySet<CsInstances>,
		modelDraws: ReadonlySet<CsInstances>,
	) {
		// what changed in the pools goes to the GPU once, before a frame,
		// then the camera drops slots that are wholly outside (forEach with
		// a kept callback: no iterator a frame)
		_scene.BeforeRender.push( () => {
			pools.forEach( FlushPool );
			triangles.forEach( FlushPool );
			modelDraws.forEach( FlushPool );
			// A stopped instance still uploads its settled previous matrix.
			this._upload?.Publish();
			pools.forEach( this._cull );
			triangles.forEach( this._cull );
			modelDraws.forEach( this._cull );
			// A frozen WebGPU render bundle stops drawing these pools after a
			// few seconds (third-person and top-down, 2026-11-07). Record it
			// again every frame until a replay keeps the same picture.
			this._scene.StaticBundle.needsUpdate = true;
			pools.forEach( this._settle );
			triangles.forEach( this._settle );
			modelDraws.forEach( this._settle );
			this._queue.Clear();
			this._drawnCount = 0;
			pools.forEach( this._submit );
			this._queue.Sort();
			const order = this._queue.Order;

			this._scene.Commands.Clear();
			for ( let i = 0; i < this._queue.Count; i++ ) {
				const pool = this._drawn[order[i]!]!;

				pool.Mesh.renderOrder = i;
				this._scene.Commands.Push( pool.Span!, pool.Mesh.count );
			}
			if ( this._batch ) {
				let count = 0;

				for ( let i = 0; i < this._drawnCount; i++ ) {
					const pool = this._drawn[i]!;

					if ( pool.EntitySlots ) {
						this._batchPools[count++] = pool;
					}
				}
				this._batch.SetPools( this._batchPools, count );
				this._batch.Prepare( this._scene.Camera );
			}
		} );
	}

	/** Draw every pooled mesh in one WebGPU submit. No upload: ignored. */
	public UseBatch( enabled: boolean ): void {
		if ( !enabled || this._batch || !this._upload ) {
			return;
		}
		this._batch = new PipelineBatch(
			this._scene.Scene,
			this._upload,
			this._scene.Arena,
			this._scene.Commands,
			this._scene.Shaded( CsScene.Lit() ),
		);
	}
}
