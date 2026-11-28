import { MeshRenderer } from "../../../../Core/Source/Engine/Components/MeshRenderer";
import type { FComponentManifest } from "../../../../Core/Source/Engine/Core/EntityManifest";
import { Meshes } from "../../../../Core/Source/Engine/Core/Shapes";
import type { FVec3Tuple } from "../../../../Core/Source/Engine/Math/Vec3";
import { LegacyToBlenderVector } from "../../../../Core/Source/Engine/Math/WorldBasis";
import type { FCompiledLevelGeometry } from "./Index.ts";
import { FindViewSector } from "./SectorBounds.ts";
import type { FSurfaceLightmap } from "../../../../Core/Source/Workers/Protocol/RenderGameLogicProtocol";

/** Expands validated geometry and explicitly preserves its Blender basis. */
export function CreateCompiledLevelMeshRenderer(
	geometry: FCompiledLevelGeometry, color?: FVec3Tuple,
	view?: string | readonly [number, number, number],
	lightmap?: FSurfaceLightmap,
) {
	const { Positions, Indices, TriangleSectors } = geometry;
	const viewSector = typeof view === "string" || view === undefined
		? view : FindViewSector( view, geometry.SectorBounds );
	const group = viewSector === undefined
		? undefined : geometry.Visibility?.get( viewSector );
	const visible = group === undefined ? undefined : new Set( group );
	const vertices: number[] = [];
	const uvs = geometry.LightmapUvs;
	const lightmapUvs: number[] | undefined = uvs && [];

	for ( let i = 0; i < Indices.length; i++ ) {
		const sector = TriangleSectors?.[Math.floor( i / 3 )];
		if ( sector != null && visible !== undefined && !visible.has( sector ) ) {
			continue;
		}
		const offset = Indices[i]! * 3;
		if ( uvs && lightmapUvs ) {
			const at = Indices[i]! * 2;
			lightmapUvs.push( uvs[at]!, uvs[at + 1]! );
		}
		vertices.push(
			Positions[offset]!, Positions[offset + 1]!, Positions[offset + 2]!,
		);
	}
	return {
		type: MeshRenderer,
		coordinateVersion: 2,
		props: {
			Mesh: Meshes.Triangles( vertices, lightmapUvs, lightmap ),
			...(color && { Color: color }),
		},
	} satisfies FComponentManifest;
}

/** Attach at the world origin. Bounds and vertices use world Blender axes. */
export class CCameraSectorMeshRenderer extends MeshRenderer {
	public Geometry!: FCompiledLevelGeometry;
	public Lightmap?: FSurfaceLightmap;
	private sector: string | undefined;

	private ViewSectorInternal(): string | undefined {
		if ( !this.Geometry.SectorBounds?.size ) {
			return undefined;
		}
		const pose = this.Engine.Render.MainCamera?.GetPose(
			this.Engine.Time.RenderStep,
		);
		if ( !pose ) {
			return undefined;
		}
		const point: FVec3Tuple = [
			pose.transform[0], pose.transform[1], pose.transform[2],
		];
		return FindViewSector(
			pose.basis === "blender" ? point : LegacyToBlenderVector( point ),
			this.Geometry.SectorBounds,
		);
	}

	public override Awake(): void {
		this.SpawnSectorInternal( this.ViewSectorInternal() );
	}

	private SpawnSectorInternal( sector: string | undefined ): void {
		this.Mesh = CreateCompiledLevelMeshRenderer(
			this.Geometry, undefined, sector, this.Lightmap,
		).props.Mesh;
		super.Awake();
		this.sector = sector;
	}

	public override Update(): void {
		const sector = this.ViewSectorInternal();
		if ( sector === this.sector ) {
			return;
		}
		this.Engine.Render.Remove( this.Entity.Id );
		this.SpawnSectorInternal( sector );
	}
}

/** @deprecated Use CCameraSectorMeshRenderer. */
export { CCameraSectorMeshRenderer as CameraSectorMeshRenderer };
