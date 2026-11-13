// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	type Material,
	MeshBasicMaterial,
	MeshBasicNodeMaterial,
	MeshLambertMaterial,
	MeshLambertNodeMaterial,
	MeshPhongMaterial,
	MeshPhongNodeMaterial,
	MeshPhysicalMaterial,
	MeshPhysicalNodeMaterial,
	MeshStandardMaterial,
	MeshStandardNodeMaterial,
	StandardNodeLibrary,
	type NodeMaterial,
} from "three/webgpu";
import { Fn, materialColor, normalLocal, vec3, vec4 } from "three/tsl";

const supported: ( new () => Material )[] = [
	MeshBasicMaterial, MeshBasicNodeMaterial,
	MeshLambertMaterial, MeshLambertNodeMaterial,
	MeshPhongMaterial, MeshPhongNodeMaterial,
	MeshStandardMaterial, MeshStandardNodeMaterial,
	MeshPhysicalMaterial, MeshPhysicalNodeMaterial,
];
const library = new StandardNodeLibrary();

/**
 * Makes an owned node material for a static model draw. Textures stay borrowed;
 * mutable material values are cloned. Custom shaders and displacement remain on
 * the original model path because instance attachment replaces shader nodes.
 */
export function PrepareStaticModelMaterial(
	source: Material,
): NodeMaterial | null {
	const fields = source as unknown as Record<string, unknown>;
	const type = supported.find( type => source.constructor === type );

	if ( !type
		|| fields.displacementMap
		|| source.onBeforeCompile !== type.prototype.onBeforeCompile
		|| source.customProgramCacheKey
			!== type.prototype.customProgramCacheKey
		|| Object.keys( source ).some(
			key => key.endsWith( "Node" ) && fields[key] != null,
		) ) {
		return null;
	}
	return library.fromMaterial( source.clone() );
}

/**
 * Call once after attaching this private, fixed-capacity instance draw. Keep
 * the model's base colour and map (including alpha), multiplied by the table's
 * linear instance tint. The table's normal is in world space: write it at the
 * vertex position stage, then use the stock view-space normal/map pipeline.
 * This private draw must remain at the scene root with an identity transform.
 */
export function PreserveStaticModelSurface( material: NodeMaterial ): void {
	const tint = material.colorNode as ReturnType<typeof vec3>;
	const normal = material.normalNode as ReturnType<typeof vec3>;
	const position = material.positionNode as ReturnType<typeof vec3>;

	material.colorNode = materialColor.mul( vec4( tint, 1 ) );
	material.positionNode = Fn( () => {
		normalLocal.assign( normal );
		return position;
	} )();
	material.normalNode = null;
}
