import { Component } from "../Core/Component";
import type { Vec3Tuple } from "../Math/Vec3";
import { MeshRenderer } from "./MeshRenderer";

export class CMaterial extends Component {
	// @Expose
	public Color: Vec3Tuple = [0.75, 0.78, 0.82];

	public SetColor( color: Vec3Tuple ): void {
		this.Color = color;
		this.Entity.GetComponent( MeshRenderer )?.SetColor( color );
	}
}
