import { MeshRenderer } from "../../../../Core/Source/Engine/Components/MeshRenderer";
import type { ComponentManifest } from "../../../../Core/Source/Engine/Core/EntityManifest";
import { Meshes } from "../../../../Core/Source/Engine/Core/Shapes";
import type { Vec3Tuple } from "../../../../Core/Source/Engine/Math/Vec3";
import type { CompiledLevelGeometry } from "./Index.ts";

/** Expands validated geometry and explicitly preserves its Blender basis. */
export function CreateCompiledLevelMeshRenderer(
	geometry: CompiledLevelGeometry, color?: Vec3Tuple,
): ComponentManifest {
	const { Positions, Indices } = geometry;
	const vertices: number[] = [];

	for ( const index of Indices ) {
		const offset = index * 3;
		vertices.push(
			Positions[offset]!, Positions[offset + 1]!, Positions[offset + 2]!,
		);
	}
	return {
		type: MeshRenderer,
		coordinateVersion: 2,
		props: { Mesh: Meshes.Triangles( vertices ), ...(color && { Color: color }) },
	};
}
