// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	BackSide,
	BoxGeometry,
	Mesh,
	Vector4,
	type Light,
	type MeshLambertNodeMaterial,
	type Scene,
} from "three/webgpu";
import { int, uniform } from "three/tsl";
import { MarchMaterial, type SdfLighting } from "./CsSdfProxies";
import { AllEdits, type SdfNodes } from "./SdfTsl";

/** Steps a pixel's march takes at most (as the Babylon marcher's). */
const MarchSteps = 160;

/**
 * Over-relaxation of the steps (Keinert et al.; the Babylon marcher's default).
 */
const Relaxation = 1.6;

/**
 * Tier B on CSRender: the whole SDF world ray marched, the volume and every
 * dynamic edit (sdf-design.md 15) - a box round the volume whose back faces
 * run the march (seen from inside it too), writing the hit's depth, so the
 * scene's meshes sort with the world by the ordinary depth test; into the
 * sun's shadow maps as well. Without a volume nothing is drawn.
 */
export class CsSdfRaymarchLayer {
	public readonly Mesh: Mesh;

	public readonly Material: MeshLambertNodeMaterial;

	/**
	 * The sphere round the box: what the march is clipped to besides the box.
	 */
	private readonly _sphere = uniform( new Vector4( 0, 0, 0, 1 ) );

	public constructor(
		private readonly _scene: Scene,
		private readonly _nodes: SdfNodes,
		lighting: SdfLighting,
		/** What lights it (MarchOptions.Lights). */
		lights?: Light[],
		/** MarchOptions.MarchedSun. */
		marchedSun = false,
	) {
		this.Material = MarchMaterial( _nodes, lighting, {
			Sphere: this._sphere,
			Mask: int( AllEdits ),
			Threshold: null,
			Steps: MarchSteps,
			Relaxation,
			...lights ? { Lights: lights } : {},
			MarchedSun: marchedSun,
		} );
		this.Material.side = BackSide;
		this.Mesh = new Mesh( new BoxGeometry( 1, 1, 1 ), this.Material );
		this.Mesh.castShadow = true;
		this.Mesh.receiveShadow = true;
		// the world, not a body: presses no grass, occludes nothing
		this.Mesh.userData["cseBody"] = false;
		this.Mesh.visible = false;
		_scene.add( this.Mesh );
	}

	/** Before every frame: the box round the volume as it is now. */
	public Update(): void {
		const nodes = this._nodes;
		const min = nodes.BoundsMin.value;
		const size = nodes.BoundsSize.value;

		this.Mesh.visible = nodes.HasVolume;
		this.Mesh.scale.copy( size );
		this.Mesh.position.copy( min ).addScaledVector( size, 0.5 );
		this.Mesh.updateMatrixWorld();
		this._sphere.value.set(
			this.Mesh.position.x,
			this.Mesh.position.y,
			this.Mesh.position.z,
			size.length() / 2,
		);
	}

	public Dispose(): void {
		this._scene.remove( this.Mesh );
		this.Mesh.geometry.dispose();
		this.Material.dispose();
	}
}
