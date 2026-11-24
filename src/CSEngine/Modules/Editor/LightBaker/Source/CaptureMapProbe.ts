import {
	BufferAttribute, BufferGeometry, Mesh, MeshBasicNodeMaterial, Scene,
} from "three/webgpu";
import type { Color, Vector3 } from "three/webgpu";
import { cameraPosition, normalWorldGeometry, positionWorld, vec4 } from "three/tsl";
import type { CompiledLevelGeometry } from "../../../Engine/CompiledMaps/Source/Index.ts";
import {
	CaptureProbeFace, type ProbeFaceRenderer,
} from "../../../Engine/CSRender/Source/CaptureProbeFace.ts";

type ProbeFace = Parameters<typeof CaptureProbeFace>[3];
type MapGeometry = Pick<CompiledLevelGeometry, "Positions" | "Indices">;

interface MapProbe {
	readonly position: Vector3;
	readonly size: number;
	readonly near: number;
	readonly far: number;
	readonly bottomUp: boolean;
}

interface MapProbeFace {
	readonly albedo: Uint8Array;
	readonly normalDistance: Uint8Array;
}

const CubeFaces = [0, 1, 2, 3, 4, 5] as const;

/** Captures one face of a static map in Blender world coordinates. */
export async function CaptureMapProbeFace(
	renderer: ProbeFaceRenderer, map: MapGeometry, albedo: Color,
	probe: MapProbe & { readonly face: ProbeFace; }, signal?: AbortSignal,
): Promise<MapProbeFace> {
	const [face] = await CaptureMapProbeFaces( renderer, map, albedo, probe, [probe.face], signal );
	return face!;
}

/** Captures +X, -X, +Y, -Y, +Z, -Z in projection order. */
export function CaptureMapProbeCube(
	renderer: ProbeFaceRenderer, map: MapGeometry, albedo: Color,
	probe: MapProbe, signal?: AbortSignal,
): Promise<readonly MapProbeFace[]> {
	return CaptureMapProbeFaces( renderer, map, albedo, probe, CubeFaces, signal );
}

async function CaptureMapProbeFaces(
	renderer: ProbeFaceRenderer, map: MapGeometry, albedo: Color,
	probe: MapProbe, faces: readonly ProbeFace[], signal?: AbortSignal,
): Promise<MapProbeFace[]> {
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
	const { position, size, near, far, bottomUp } = probe;
	try {
		const result: MapProbeFace[] = [];
		for ( const face of faces ) {
			// Albedo alpha is coverage. The second pass stores normals in RGB and
			// radial distance divided by far in alpha, in the same texel order.
			mesh.material = surface;
			const color = await CaptureProbeFace(
				renderer, scene, position, face, size, near, far, bottomUp, signal,
			);
			mesh.material = data;
			const normalDistance = await CaptureProbeFace(
				renderer, scene, position, face, size, near, far, bottomUp, signal,
			);
			result.push( { albedo: color, normalDistance } );
		}
		return result;
	} finally {
		surface.dispose();
		data.dispose();
		geometry.dispose();
	}
}
