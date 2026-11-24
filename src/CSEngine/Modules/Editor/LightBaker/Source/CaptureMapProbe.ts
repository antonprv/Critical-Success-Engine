import {
	BufferAttribute, BufferGeometry, Mesh, MeshBasicNodeMaterial, Scene,
} from "three/webgpu";
import type { Color, Vector3 } from "three/webgpu";
import { cameraPosition, normalWorldGeometry, positionWorld, vec4 } from "three/tsl";
import type { CompiledLevelGeometry } from "../../../Engine/CompiledMaps/Source/Index.ts";
import {
	CaptureProbeFace, type ProbeFaceRenderer,
} from "../../../Engine/CSRender/Source/CaptureProbeFace.ts";

/** Captures one face of a static map in Blender world coordinates. */
export async function CaptureMapProbeFace(
	renderer: ProbeFaceRenderer,
	map: Pick<CompiledLevelGeometry, "Positions" | "Indices">,
	albedo: Color,
	probe: {
		readonly position: Vector3;
		readonly face: Parameters<typeof CaptureProbeFace>[3];
		readonly size: number;
		readonly near: number;
		readonly far: number;
		readonly bottomUp: boolean;
	},
	signal?: AbortSignal,
): Promise<{ albedo: Uint8Array; normalDistance: Uint8Array; }> {
	signal?.throwIfAborted();
	const indexed = new BufferGeometry();
	indexed.setAttribute( "position", new BufferAttribute( map.Positions, 3 ) );
	indexed.setIndex( new BufferAttribute( map.Indices, 1 ) );
	const geometry = indexed.toNonIndexed();
	indexed.dispose();
	geometry.computeVertexNormals();

	const surface = new MeshBasicNodeMaterial( { color: albedo, toneMapped: false } );
	const data = new MeshBasicNodeMaterial( { toneMapped: false } );
	data.fragmentNode = vec4(
		normalWorldGeometry.mul( 0.5 ).add( 0.5 ),
		positionWorld.distance( cameraPosition ).div( probe.far ).clamp(),
	);
	const mesh = new Mesh( geometry, surface );
	const scene = new Scene();
	scene.add( mesh );
	const { position, face, size, near, far, bottomUp } = probe;
	try {
		// Albedo alpha is coverage. The second pass stores normals in RGB and
		// radial distance divided by far in alpha, in the same texel order.
		const color = await CaptureProbeFace(
			renderer, scene, position, face, size, near, far, bottomUp, signal,
		);
		mesh.material = data;
		const normalDistance = await CaptureProbeFace(
			renderer, scene, position, face, size, near, far, bottomUp, signal,
		);
		return { albedo: color, normalDistance };
	} finally {
		surface.dispose();
		data.dispose();
		geometry.dispose();
	}
}
