// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CsModel } from "./CsModels";
import {
	InstancedMesh, Matrix4, Mesh, SkinnedMesh, Vector3, type Object3D,
} from "three/webgpu";

/** Extract visible mesh vertices in the local basis used by SpawnModel. */
export function ModelCollisionPoints( model: CsModel ): number[] {
	const points: number[] = [];
	const vertex = new Vector3();
	const seen = new Set<string>();
	const visit = ( node: Object3D, parent: Matrix4 ): void => {
		if ( !node.visible ) {
			return;
		}
		// The scene supplies the entire root pose. Only descendants contribute
		// their local transforms, as they do in the rendered object.
		const transform = node === model.Root ? parent
			: parent.clone().multiply( node.matrixAutoUpdate
				? new Matrix4().compose( node.position, node.quaternion, node.scale )
				: node.matrix );

		if ( node instanceof Mesh ) {
			if ( node instanceof InstancedMesh || node instanceof SkinnedMesh ) {
				throw new Error( "Collision models require ordinary meshes." );
			}
			const { geometry } = node;
			const position = geometry.getAttribute( "position" );
			const index = geometry.getIndex();
			const end = Math.min(
				index?.count ?? position?.count ?? 0,
				geometry.drawRange.start + geometry.drawRange.count,
			);

			for ( let i = geometry.drawRange.start; i < end; i++ ) {
				node.getVertexPosition( index?.getX( i ) ?? i, vertex )
					.applyMatrix4( transform );
				const { x, y, z } = vertex;

				if ( !Number.isFinite( x ) || !Number.isFinite( y )
					|| !Number.isFinite( z ) ) {
					throw new Error( "Model collision contains an invalid vertex." );
				}
				const key = `${ x },${ y },${ z }`;

				if ( !seen.has( key ) ) {
					seen.add( key );
					points.push( x, y, z );
				}
			}
		}
		for ( const child of node.children ) {
			visit( child, transform );
		}
	};

	visit( model.Root, new Matrix4() );
	return points;
}
