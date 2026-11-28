export {
	CCameraSectorMeshRenderer, CameraSectorMeshRenderer,
	CreateCompiledLevelMeshRenderer,
} from "./GeometryMesh.ts";

export { ReadCompiledLevelGeometry, type CompiledLevelGeometry, type FCompiledLevelGeometry } from "./ReadCompiledLevelGeometry.ts";

import type { FCompiledLevelGeometry } from "./ReadCompiledLevelGeometry.ts";

/** Expand every triangle in Blender axes, independent of camera visibility. */
export function ExpandCompiledLevelTriangles(
	{ Positions, Indices }: FCompiledLevelGeometry,
): number[] {
	const vertices: number[] = [];
	for ( const index of Indices ) {
		const offset = index * 3;
		vertices.push( Positions[offset]!, Positions[offset + 1]!, Positions[offset + 2]! );
	}
	return vertices;
}
