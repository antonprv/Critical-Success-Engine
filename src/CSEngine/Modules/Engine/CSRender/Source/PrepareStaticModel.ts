// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	BatchedMesh,
	InstancedMesh,
	Matrix4,
	Mesh,
	SkinnedMesh,
	type BufferGeometry,
	type Material,
	type Object3D,
} from "three/webgpu";
import type { CsModel } from "./CsModels";

export interface PreparedStaticModel {
	/** Entity-local geometry; the caller owns and disposes this clone. */
	Geometry: BufferGeometry;
	/** Borrowed unchanged, including its textures and shader nodes. */
	Material: Material;
}

/**
 * Prepares only a single static mesh for a future instance draw. The current
 * SpawnModel contract replaces the root pose and scale with the entity pose
 * and a uniform scale; only descendant local transforms are baked here.
 * Unsupported models return null without changing the loaded asset.
 */
export function PrepareStaticModel(
	model: CsModel,
	scale = 1,
): PreparedStaticModel | null {
	if ( model.Animations.length > 0 || !Number.isFinite( scale )
		|| scale <= 0 || !model.Root.matrixAutoUpdate ) {
		return null;
	}
	let found: PreparedStaticModel | null = null;
	let transform: Matrix4 | null = null;
	let unsupported = false;
	const visit = ( node: Object3D, parent: Matrix4, root: boolean ): void => {
		if ( !node.visible
			|| node.layers.mask !== 1
			|| node.renderOrder !== 0 ) {
			unsupported = true;
			return;
		}
		const local = root ? new Matrix4().makeScale( scale, scale, scale )
			: node.matrixAutoUpdate
				? new Matrix4().compose(
					node.position,
					node.quaternion,
					node.scale,
				)
				: node.matrix.clone();
		const world = parent.clone().multiply( local );

		// Reflected winding and singular normals stay on the original path.
		if ( !world.elements.every( Number.isFinite )
			|| world.determinant() <= 0 ) {
			unsupported = true;
			return;
		}
		if ( node instanceof Mesh ) {
			const position = node.geometry.getAttribute( "position" );

			if ( found || node instanceof SkinnedMesh
			|| node instanceof InstancedMesh
				|| node instanceof BatchedMesh || Array.isArray( node.material )
				|| node.customDepthMaterial || node.customDistanceMaterial
				|| Object.keys( node.geometry.morphAttributes ).length > 0
				|| !position || position.itemSize !== 3
				|| position.count < 3 ) {
				unsupported = true;
				return;
			}
			found = { Geometry: node.geometry, Material: node.material };
			transform = world;
		} else if ( node.type !== "Group" && node.type !== "Scene"
			&& node.type !== "Object3D" ) {
			unsupported = true;
			return;
		}
		for ( const child of node.children ) {
			visit( child, world, false );
		}
	};

	visit( model.Root, new Matrix4(), true );
	const selected = found as PreparedStaticModel | null;

	if ( unsupported || selected === null ) {
		return null;
	}
	const geometry = selected.Geometry.clone();

	geometry.applyMatrix4( transform! );
	geometry.computeBoundingBox();
	geometry.computeBoundingSphere();
	return { Geometry: geometry, Material: selected.Material };
}
