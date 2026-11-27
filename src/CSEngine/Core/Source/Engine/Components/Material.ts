import { CComponent } from "../Core/Component";
import type { FVec3Tuple } from "../Math/Vec3";
import { CMeshRenderer } from "./MeshRenderer";

export class CMaterial extends CComponent {
	// @Expose
	public Color: FVec3Tuple = [0.75, 0.78, 0.82];

	public SetColor( color: FVec3Tuple ): void {
		this.Color = color;
		this.Entity.GetComponent( CMeshRenderer )?.SetColor( color );
	}
}
