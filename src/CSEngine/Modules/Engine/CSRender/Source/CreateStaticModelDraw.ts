// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { Object3D, Scene } from "three/webgpu";
import { CsInstances } from "./CsInstances";
import type { CsModel } from "./CsModels";
import type { GpuInstanceUpload } from "./GpuInstanceUpload";
import { PrepareStaticModel } from "./PrepareStaticModel";
import {
	PrepareStaticModelMaterial,
	PreserveStaticModelSurface,
} from "./PrepareStaticModelMaterial";

/** Internal owned draw; the loaded asset and its textures stay borrowed. */
export interface StaticModelDraw {
	Pool: CsInstances;
	Slot: number;
	Dispose(): void;
}

/**
 * Builds one fixed-capacity, entity-addressed draw. Unsupported assets return
 * null before claiming a row. Failures release only resources owned here.
 * Scene and parent transforms must be identity, as for other table draws.
 */
export function CreateStaticModelDraw(
	model: CsModel,
	scene: Scene,
	parent: Object3D,
	upload: GpuInstanceUpload,
	id: number,
	renderSlot: number,
	pose: readonly number[],
	color: [number, number, number],
	scale = 1,
): StaticModelDraw | null {
	const prepared = PrepareStaticModel( model, scale );

	if ( !prepared ) {
		return null;
	}
	const geometry = prepared.Geometry;
	let pool: CsInstances | null = null;
	let material: ReturnType<typeof PrepareStaticModelMaterial> = null;
	let disposed = false;
	const dispose = (): void => {
		if ( disposed ) {
			return;
		}
		disposed = true;
		pool?.Dispose();
		geometry.dispose();
		material?.dispose();
	};

	try {
		material = PrepareStaticModelMaterial( prepared.Material );
		if ( !material ) {
			dispose();
			return null;
		}
		pool = new CsInstances(
			scene, geometry, material, 1, upload, parent, true,
		);
		PreserveStaticModelSurface( material );
		const slot = pool.Add( id, pose, color, renderSlot );

		return { Pool: pool, Slot: slot, Dispose: dispose };
	} catch ( error ) {
		dispose();
		throw error;
	}
}
