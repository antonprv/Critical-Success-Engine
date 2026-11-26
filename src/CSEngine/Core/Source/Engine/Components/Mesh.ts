import { MeshRenderer } from "./MeshRenderer";
import { CMaterial } from "./Material";
import { ResolveMapMesh, type EMapMeshPreset } from "./MapMeshSelection";

export class CMesh extends MeshRenderer {
	// @Expose
	public Preset: EMapMeshPreset = "Box";

	// @Expose
	public Model = "";

	public override Awake(): void {
		this.Mesh = ResolveMapMesh( this.Preset, this.Model );
		this.Color = this.Entity.GetComponent( CMaterial )?.Color ?? this.Color;
		super.Awake();
	}
}
