export {
	CameraSectorMeshRenderer, CreateCompiledLevelMeshRenderer,
} from "./GeometryMesh.ts";

export { ReadCompiledLevelGeometry, type CompiledLevelGeometry } from "./ReadCompiledLevelGeometry.ts";

import type { CompiledLevelGeometry } from "./ReadCompiledLevelGeometry.ts";

/** Expand every triangle in Blender axes, independent of camera visibility. */
export function ExpandCompiledLevelTriangles(
	{ Positions, Indices }: CompiledLevelGeometry,
): number[] {
	const vertices: number[] = [];
	for ( const index of Indices ) {
		const offset = index * 3;
		vertices.push( Positions[offset]!, Positions[offset + 1]!, Positions[offset + 2]! );
	}
	return vertices;
}
