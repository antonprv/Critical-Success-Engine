// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { RendMesh } from "../../Workers/Common/CommonEnums";
import type {
	MeshDescriptor,
} from "../../Workers/Protocol/RenderGameLogicProtocol";
import {
	BlenderToLegacyExtents,
	BlenderToLegacyPoints,
	LegacyToBlenderExtents,
	LegacyToBlenderPoints,
} from "../Math/WorldBasis";

/**
 * Copy native mesh geometry to the legacy render wire. Asset URLs stay
 * unchanged.
 */
export function LegacyRenderMesh( mesh: MeshDescriptor ): MeshDescriptor {
	switch ( mesh.shape ) {
		case RendMesh.Box: return {
			...mesh,
			size: BlenderToLegacyExtents( mesh.size ),
		};
		case RendMesh.Triangles: return {
			...mesh,
			vertices: BlenderToLegacyPoints( mesh.vertices ),
		};
		default: return { ...mesh };
	}
}

/** Copy version-1 authored mesh geometry to native Blender axes. */
export function NativeRenderMesh( mesh: MeshDescriptor ): MeshDescriptor {
	switch ( mesh.shape ) {
		case RendMesh.Box: return {
			...mesh,
			size: LegacyToBlenderExtents( mesh.size ),
		};
		case RendMesh.Triangles: return {
			...mesh,
			vertices: LegacyToBlenderPoints( mesh.vertices ),
		};
		default: return { ...mesh };
	}
}
