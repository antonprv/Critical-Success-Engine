// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ERendMesh } from "../../Workers/Common/CommonEnums";
import type {
	FMeshDescriptor,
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
export function LegacyRenderMesh( mesh: FMeshDescriptor ): FMeshDescriptor {
	switch ( mesh.shape ) {
		case ERendMesh.Box: return {
			...mesh,
			size: BlenderToLegacyExtents( mesh.size ),
		};
		case ERendMesh.Triangles: return {
			...mesh,
			vertices: BlenderToLegacyPoints( mesh.vertices ),
		};
		default: return { ...mesh };
	}
}

/** Copy version-1 authored mesh geometry to native Blender axes. */
export function NativeRenderMesh( mesh: FMeshDescriptor ): FMeshDescriptor {
	switch ( mesh.shape ) {
		case ERendMesh.Box: return {
			...mesh,
			size: LegacyToBlenderExtents( mesh.size ),
		};
		case ERendMesh.Triangles: return {
			...mesh,
			vertices: LegacyToBlenderPoints( mesh.vertices ),
		};
		default: return { ...mesh };
	}
}
