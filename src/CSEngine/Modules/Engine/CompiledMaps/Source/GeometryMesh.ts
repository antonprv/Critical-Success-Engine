import { MeshRenderer } from "../../../../Core/Source/Engine/Components/MeshRenderer";
import type { ComponentManifest } from "../../../../Core/Source/Engine/Core/EntityManifest";
import { Meshes } from "../../../../Core/Source/Engine/Core/Shapes";
import type { Vec3Tuple } from "../../../../Core/Source/Engine/Math/Vec3";
import type { CompiledLevelGeometry } from "./Index.ts";
import { FindViewSector } from "./SectorBounds.ts";

/** Expands validated geometry and explicitly preserves its Blender basis. */
export function CreateCompiledLevelMeshRenderer(
	geometry: CompiledLevelGeometry, color?: Vec3Tuple,
	view?: string | readonly [number, number, number],
): ComponentManifest {
	const { Positions, Indices, TriangleSectors } = geometry;
	const viewSector = typeof view === "string" || view === undefined
		? view : FindViewSector( view, geometry.SectorBounds );
	const group = viewSector === undefined
		? undefined : geometry.Visibility?.get( viewSector );
	const visible = group === undefined ? undefined : new Set( group );
	const vertices: number[] = [];

	for ( let i = 0; i < Indices.length; i++ ) {
		const sector = TriangleSectors?.[Math.floor( i / 3 )];
		if ( sector != null && visible !== undefined && !visible.has( sector ) ) {
			continue;
		}
		const offset = Indices[i]! * 3;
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
