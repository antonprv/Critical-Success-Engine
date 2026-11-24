import {
	BufferAttribute, BufferGeometry, Color, DoubleSide, Mesh, MeshBasicNodeMaterial, Scene,
} from "three/webgpu";
import type { Vector3 } from "three/webgpu";
import { cameraPosition, frontFacing, normalWorldGeometry, output, positionWorld, vec4 } from "three/tsl";
import type { CompiledLevelGeometry } from "../../../Engine/CompiledMaps/Source/Index.ts";
import {
	CaptureProbeFace, type ProbeFaceRenderer,
} from "../../../Engine/CSRender/Source/CaptureProbeFace.ts";

/** Linear RGB shared by the map or resolved in compiled triangle order. */
type MapAlbedo = Color | readonly Color[];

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
	renderer: ProbeFaceRenderer, map: MapGeometry, albedo: MapAlbedo,
	probe: MapProbe & { readonly face: ProbeFace; }, signal?: AbortSignal,
): Promise<MapProbeFace> {
	const [face] = await CaptureMapProbeFaces( renderer, map, albedo, probe, [probe.face], signal );
	return face!;
}

/** Captures +X, -X, +Y, -Y, +Z, -Z in projection order. */
export function CaptureMapProbeCube(
	renderer: ProbeFaceRenderer, map: MapGeometry, albedo: MapAlbedo,
	probe: MapProbe, signal?: AbortSignal, yieldCapture?: () => Promise<void>,
): Promise<readonly MapProbeFace[]> {
	return CaptureMapProbeFaces( renderer, map, albedo, probe, CubeFaces, signal, yieldCapture );
}

/** Resolves each referenced material once before capturing the probe cube. */
export async function CaptureMaterialMapProbeCube(
	renderer: ProbeFaceRenderer,
	map: MapGeometry & Pick<CompiledLevelGeometry, "TriangleMaterials">,
	probe: MapProbe,
	fallback: Color,
	resolveAlbedo: ( material: string, signal?: AbortSignal ) => Promise<Color | undefined>,
	signal?: AbortSignal,
	yieldCapture?: () => Promise<void>,
): Promise<readonly MapProbeFace[]> {
	signal?.throwIfAborted();
	if ( !map.TriangleMaterials ) {
		return CaptureMapProbeCube( renderer, map, fallback, probe, signal, yieldCapture );
	}

	const resolved = new Map<string, Color>();
	const albedo: Color[] = [];
	for ( const material of map.TriangleMaterials ) {
		if ( material === null ) {
			albedo.push( fallback );
			continue;
		}
		let color = resolved.get( material );
		if ( !color ) {
			color = await resolveAlbedo( material, signal );
			signal?.throwIfAborted();
			if ( !color ) {
				throw new Error( `Missing map material "${ material }"` );
			}
			color = color.clone();
			resolved.set( material, color );
		}
		albedo.push( color );
	}
	return CaptureMapProbeCube( renderer, map, albedo, probe, signal, yieldCapture );
}

async function CaptureMapProbeFaces(
	renderer: ProbeFaceRenderer, map: MapGeometry, albedo: MapAlbedo,
	probe: MapProbe, faces: readonly ProbeFace[], signal?: AbortSignal,
	yieldCapture?: () => Promise<void>,
): Promise<MapProbeFace[]> {
	signal?.throwIfAborted();
	if ( !(albedo instanceof Color) && albedo.length * 3 !== map.Indices.length ) {
		throw new RangeError( "Expected one albedo per compiled triangle" );
	}
	const indexed = new BufferGeometry();
	indexed.setAttribute( "position", new BufferAttribute( map.Positions, 3 ) );
	indexed.setIndex( new BufferAttribute( map.Indices, 1 ) );
	const geometry = indexed.toNonIndexed();
	indexed.dispose();
	geometry.computeVertexNormals();

	const surface = new MeshBasicNodeMaterial( { toneMapped: false, side: DoubleSide } );
	if ( albedo instanceof Color ) {
		surface.color.copy( albedo );
	} else {
		const colors = new Float32Array( map.Indices.length * 3 );
		for ( const [triangle, color] of albedo.entries() ) {
			const offset = triangle * 9;
			color.toArray( colors, offset );
			color.toArray( colors, offset + 3 );
			color.toArray( colors, offset + 6 );
		}
		geometry.setAttribute( "color", new BufferAttribute( colors, 3 ) );
		surface.vertexColors = true;
	}
	surface.outputNode = vec4( output.rgb, frontFacing.select( 1, 0.5 ) );
	const data = new MeshBasicNodeMaterial( { toneMapped: false, side: DoubleSide } );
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
			if ( yieldCapture && result.length > 0 ) await yieldCapture();
			signal?.throwIfAborted();
			// Albedo alpha marks empty (0), back (128) and front (255) texels. The second pass stores normals in RGB and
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
