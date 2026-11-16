// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	BackSide,
	BoxGeometry,
	FloatType,
	Mesh,
	NearestFilter,
	RedFormat,
	RenderTarget,
	Scene as ThreeScene,
	Vector2,
	Vector4,
	type Light,
	type MeshBasicNodeMaterial,
	type MeshLambertNodeMaterial,
	type PerspectiveCamera,
	type Object3D,
} from "three/webgpu";
import type { CsPassDraw } from "@cse/render";
import { int, uniform } from "three/tsl";
import {
	ConeMaterial,
	LightMaterial,
	MarchMaterial,
	type MarchOptions,
	type SdfLighting,
} from "./CsSdfProxies";
import { AllEdits, type SdfNodes } from "./SdfTsl";

/** Steps a pixel's march takes at most (as the Babylon marcher's). */
const MarchSteps = 160;

/** Screen pixels a texel of the cone march spans, across and down. */
export const ConeTile = 8;

/** The light buffer's size, of the frame's each way. */
export const LightScale = 0.5;

/** The cones' spread over the pixel's (as the Babylon marcher's ConeSpread). */
const ConeSpread = 1.5;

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
 *
 * With the passes before the frame (DrawPasses: float targets, not on
 * WebGL1) the frame's rays start where their tile's cone stopped, and its
 * soft shadow and occlusion come from the light buffer.
 */
export class CsSdfRaymarchLayer {
	public readonly Mesh: Mesh;

	public readonly Material: MeshLambertNodeMaterial;

	/** The cone march's target (null: none, the rays start at the box). */
	public readonly Cone: RenderTarget | null;

	/**
	 * The light buffer (at LightScale of the frame; null: none, each pixel
	 * marches its soft shadow and occlusion).
	 */
	public readonly Light: RenderTarget | null;

	private readonly _lightScene = new ThreeScene();

	private readonly _lightMesh: Mesh | null = null;

	/** The light buffer's texels across and down. */
	private readonly _lightSize = uniform( new Vector2( 1, 1 ) );

	private readonly _coneScene = new ThreeScene();

	private readonly _coneMesh: Mesh | null = null;

	/**
	 * The cones' radius a unit away: the cone pass's, the frame's correction.
	 */
	private readonly _spread = uniform( 0 );

	/**
	 * The sphere round the box: what the march is clipped to besides the box.
	 */
	private readonly _sphere = uniform( new Vector4( 0, 0, 0, 1 ) );

	public constructor(
		private readonly _scene: Object3D,
		private readonly _nodes: SdfNodes,
		lighting: SdfLighting,
		/** What lights it (MarchOptions.Lights). */
		lights?: Light[],
		/** MarchOptions.MarchedSun. */
		marchedSun = false,
		/** With the cone march (float render targets). */
		cone = true,
	) {
		this.Cone = cone
			? new RenderTarget(
				1,
				1,
				{
					type: FloatType,
					format: RedFormat,
					minFilter: NearestFilter,
					magFilter: NearestFilter,
					depthBuffer: true,
				},
			)
			: null;
		this.Light = cone
			? new RenderTarget(
				1,
				1,
				{
					type: FloatType,
					minFilter: NearestFilter,
					magFilter: NearestFilter,
					depthBuffer: true,
				},
			)
			: null;
		const options: MarchOptions = {
			Sphere: this._sphere,
			Mask: int( AllEdits ),
			Threshold: null,
			Steps: MarchSteps,
			Relaxation,
			...lights ? { Lights: lights } : {},
			MarchedSun: marchedSun,
			Cone: this.Cone
				? { Texture: this.Cone.texture, Tan: this._spread }
				: null,
			Side: BackSide,
		};

		this.Material = MarchMaterial( _nodes, lighting, {
			...options,
			Light: this.Light
				? { Texture: this.Light.texture, Size: this._lightSize }
				: null,
		} );
		this.Mesh = new Mesh( new BoxGeometry( 1, 1, 1 ), this.Material );
		this.Mesh.castShadow = true;
		this.Mesh.receiveShadow = true;
		// the world, not a body: presses no grass, occludes nothing
		this.Mesh.userData["cseBody"] = false;
		this.Mesh.visible = false;
		_scene.add( this.Mesh );
		if ( this.Cone ) {
			const material: MeshBasicNodeMaterial = ConeMaterial(
				_nodes,
				this._sphere,
				this._spread,
			);

			material.side = BackSide;
			this._coneMesh = new Mesh( this.Mesh.geometry, material );
			this._coneMesh.matrixAutoUpdate = false;
			this._coneScene.add( this._coneMesh );
			this._lightMesh = new Mesh(
				this.Mesh.geometry,
				LightMaterial( _nodes, lighting, options ),
			);
			this._lightMesh.matrixAutoUpdate = false;
			this._lightScene.add( this._lightMesh );
		}
	}

	/**
	 * The passes before the frame: the cone march (a texel a tile of the
	 * screen, cones as wide as a texel and a half), then the light buffer
	 * (from the cones too).
	 */
	public DrawPasses( draw: CsPassDraw, camera: PerspectiveCamera ): void {
		if ( !this.Cone || !this.Mesh.visible ) {
			return;
		}
		const width = Math.max( 1, Math.ceil( draw.Width / ConeTile ) );
		const height = Math.max( 1, Math.ceil( draw.Height / ConeTile ) );

		this.Cone.setSize( width, height );
		this._spread.value = Math.tan( camera.fov * Math.PI / 360 )
			* 2
			/ height
			* ConeSpread;
		this._coneMesh!.matrix.copy( this.Mesh.matrixWorld );
		this._coneMesh!.matrixWorld.copy( this.Mesh.matrixWorld );
		draw.Into( this.Cone, this._coneScene, camera );
		const lightWidth = Math.max( 1, Math.ceil( draw.Width * LightScale ) );
		const lightHeight = Math.max(
			1,
			Math.ceil( draw.Height * LightScale ),
		);

		this.Light!.setSize( lightWidth, lightHeight );
		this._lightSize.value.set( lightWidth, lightHeight );
		this._lightMesh!.matrix.copy( this.Mesh.matrixWorld );
		this._lightMesh!.matrixWorld.copy( this.Mesh.matrixWorld );
		draw.Into( this.Light!, this._lightScene, camera );
	}

	/** Before every frame: the box round the volume as it is now. */
	public Update(): void {
		const nodes = this._nodes;
		const min = nodes.BoundsMin.value;
		const size = nodes.BoundsSize.value;

		this.Mesh.visible = nodes.HasVolume;
		this.Mesh.scale.copy( size );
		this.Mesh.position.copy( min ).addScaledVector( size, 0.5 );
		if ( nodes.Basis === "blender" ) {
			const { y, z } = this.Mesh.position;
			this.Mesh.position.set( this.Mesh.position.x, -z, y );
			this.Mesh.scale.set( size.x, size.z, size.y );
		}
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
		// the renderer's state for the object itself (CsSdfMeshLayer.Drop)
		this.Mesh.dispatchEvent( { type: "dispose" } );
		this.Material.dispose();
		for ( const mesh of [ this._coneMesh, this._lightMesh ] ) {
			( mesh?.material as MeshBasicNodeMaterial | undefined )?.dispose();
		}
		this.Cone?.dispose();
		this.Light?.dispose();
	}
}
