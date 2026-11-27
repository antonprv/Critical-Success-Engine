// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FMeshDescriptor,
} from "../../Workers/Protocol/RenderGameLogicProtocol";
import { CComponent } from "../Core/Component";
import type { FVec3Tuple } from "../Math/Vec3";
import { NativeRenderMesh } from "../Services/RenderMeshBasis";
import { CMaterial } from "./Material";
import { ResolveMapMesh, type EMapMeshPreset } from "./MapMeshSelection";
import { ERendMesh } from "../../Workers/Common/CommonEnums";
import { RoundShapeScale, ScaledCapsuleHeight } from "../Core/Shapes";

/**
 * Draws a mesh at the entity's transform. The mesh lives in the render worker;
 * this component spawns it on Awake, removes it on destroy, and the runtime
 * streams the entity's (interpolated) pose to it every frame.
 */
export class CMeshRenderer extends CComponent {
	public static ToNativeSceneProps(
		props: Readonly<Record<string, unknown>>,
	): Record<string, unknown> {
		const mesh = props["Mesh"] as FMeshDescriptor | null | undefined;

		return mesh
			? { ...props, Mesh: NativeRenderMesh( mesh ) }
			: { ...props };
	}

	public Mesh: FMeshDescriptor | null = null;

	// @Expose
	public Preset: EMapMeshPreset | "" = "";

	// @Expose
	public Model = "";

	/** rgb 0..1 */
	public Color: FVec3Tuple = [0.75, 0.78, 0.82];

	public Visible = true;

	/** Resolve authored geometry before any component's Awake hook runs. */
	public ResolveMesh(): FMeshDescriptor | null {
		return this.Preset || this.Model
			? ResolveMapMesh( this.Preset, this.Model )
			: this.Mesh;
	}

	public override Awake(): void {
		this.Mesh = this.ResolveMesh();
		if ( !this.Mesh ) {
			return;
		}

		this.Color = this.Entity.GetComponent( CMaterial )?.Color ?? this.Color;
		const [x, y, z] = this.Entity.Scale;
		let mesh = this.Mesh.shape === ERendMesh.Box
			? { ...this.Mesh, size: [
				this.Mesh.size[0] * x, this.Mesh.size[1] * y, this.Mesh.size[2] * z,
			] as FVec3Tuple }
			: this.Mesh;

		if ( mesh.shape === ERendMesh.Triangles && ( x !== 1 || y !== 1 || z !== 1 ) ) {
			const scale = this.Entity.Scale;

			mesh = { ...mesh, vertices: mesh.vertices.map(
				( value, index ) => value * scale[index % 3]!,
			) };
		}

		if ( mesh.shape === ERendMesh.Gltf && ( x !== 1 || y !== 1 || z !== 1 ) ) {
			mesh = { ...mesh, scale: [x, z, y] };
		}
		if ( x !== 1 || y !== 1 || z !== 1 ) {
			const scale = RoundShapeScale( this.Entity.Scale );

			switch ( mesh.shape ) {
				case ERendMesh.Sphere:
					mesh = { ...mesh, diameter: mesh.diameter * scale.Sphere };
					break;
				case ERendMesh.Cylinder:
					mesh = { ...mesh, diameter: mesh.diameter * scale.Radius,
						height: mesh.height * scale.Height };
					break;
				case ERendMesh.Capsule: {
					const radius = mesh.radius * scale.Radius;

					mesh = { ...mesh, radius,
						height: ScaledCapsuleHeight( mesh.height * scale.Height, radius ) };
					break;
				}
			}
		}

		this.Engine.Render.Spawn(
			this.Entity.Id,
			mesh,
			this.Transform.ToFlat(),
			this.Color,
			this.Transform.Slot,
		);
		if ( !this.Visible ) {
			this.Engine.Render.SetVisible( this.Entity.Id, false );
		}
		this.Engine.World.AddRenderable( this.Entity );
	}

	public SetVisible( visible: boolean ): void {
		if ( this.Visible === visible ) {
			return;
		}
		this.Visible = visible;
		if ( this.Mesh ) {
			this.Engine.Render.SetVisible( this.Entity.Id, visible );
		}
	}

	public SetColor( color: FVec3Tuple ): void {
		this.Color = color;
		if ( this.Mesh ) {
			this.Engine.Render.SetColor( this.Entity.Id, color );
		}
	}

	public override OnEnable(): void {
		if ( this.Mesh ) {
			this.Engine.Render.SetVisible( this.Entity.Id, this.Visible );
		}
	}

	public override OnDisable(): void {
		if ( this.Mesh ) {
			this.Engine.Render.SetVisible( this.Entity.Id, false );
		}
	}

	public override OnDestroy(): void {
		if ( !this.Mesh ) {
			return;
		}
		this.Engine.Render.Remove( this.Entity.Id );
		this.Engine.World.RemoveRenderable( this.Entity.Id );
	}
}

/** @deprecated Use CMeshRenderer. */
export { CMeshRenderer as MeshRenderer };
