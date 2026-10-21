// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	BoxGeometry,
	CapsuleGeometry,
	Color,
	CylinderGeometry,
	DirectionalLight,
	HemisphereLight,
	Mesh,
	MeshBasicNodeMaterial,
	MeshLambertNodeMaterial,
	PerspectiveCamera,
	SRGBColorSpace,
	Scene,
	SphereGeometry,
	type BufferGeometry,
} from "three/webgpu";

type Tuple3 = [number, number, number];

/** A shape of the engine's primitives (sizes as the physics has them). */
export type CsShape =
	| { Kind: "Box"; Size: Tuple3; }
	| { Kind: "Sphere"; Diameter: number; }
	/** Height with the caps. */
	| { Kind: "Capsule"; Radius: number; Height: number; }
	| { Kind: "Cylinder"; Diameter: number; Height: number; };

/**
 * How a surface is shaded, on the node system (TSL): "Lambert" lit by the
 * scene's lights (diffuse), "Basic" its colour as it is (unlit).
 */
export type CsMaterial = "Lambert" | "Basic";

/** A material of the node system with a colour. */
type NodeMaterial = MeshLambertNodeMaterial | MeshBasicNodeMaterial;

export interface CsSceneOptions {
	/**
	 * Compiles a mesh's material (the renderer's compileAsync: on WebGL2
	 * with KHR_parallel_shader_compile, not blocking the frame). Given, a new
	 * mesh is drawn with a fallback material until its own is ready - no
	 * frame waits for a shader.
	 */
	Compile?: ( mesh: Mesh ) => Promise<unknown>;
}

/** A pose: position, then rotation as a quaternion. */
export type CsPose = readonly [
	number, number, number,
	number, number, number, number,
];

/**
 * The scene CSRender draws: the engine's entities by id, a camera, the light
 * the Babylon renderer has (a sky light and a sun). Right-handed, Y up,
 * forward -Z, as the engine and the physics are. Flat in, nothing of three.js
 * out: the engine gives ids, shapes and numbers.
 */
export class CsScene {
	public readonly Scene = new Scene();

	public readonly Camera = new PerspectiveCamera( 60, 1, 0.05, 500 );

	private readonly _entities = new Map<number, Mesh>();

	/** A new mesh's material while its own compiles: plain grey, unlit. */
	public readonly Fallback = CsScene.Unlit( {
		color: new Color( 0x808080 ),
	} );

	/** The entities' own materials (drawn with the fallback until compiled). */
	private readonly _materials = new Map<number, NodeMaterial>();

	public constructor( private readonly _options: CsSceneOptions = {} ) {
		this.SetClearColor( 0.08, 0.1, 0.14 );
		this.Camera.position.set( 0, 8, 13 );
		this.Camera.lookAt( 0, 1, 0 );
		const sky = new HemisphereLight( 0xffffff, 0x40404d, 0.65 * Math.PI );
		const sun = new DirectionalLight( 0xffffff, 0.7 * Math.PI );

		sun.position.set( 0.4, 1, 0.5 );
		this.Scene.add( sky, sun );
	}

	public get Count(): number {
		return this._entities.size;
	}

	public SetClearColor( r: number, g: number, b: number ): void {
		this.Scene.background = CsScene.Srgb( [ r, g, b ] );
	}

	/** The screen's width over height. */
	public SetAspect( aspect: number ): void {
		this.Camera.aspect = aspect;
		this.Camera.updateProjectionMatrix();
	}

	/** The camera's pose and vertical field of view (radians). */
	public PoseCamera( pose: CsPose, fov: number ): void {
		this.Camera.position.set( pose[0], pose[1], pose[2] );
		this.Camera.quaternion.set( pose[3], pose[4], pose[5], pose[6] );
		this.Camera.fov = fov * 180 / Math.PI;
		this.Camera.updateProjectionMatrix();
	}

	/** An entity's mesh (one already there is replaced). */
	public Spawn(
		id: number,
		shape: CsShape,
		pose: CsPose,
		color: Tuple3 = [ 0.8, 0.8, 0.8 ],
		shading: CsMaterial = "Lambert",
	): void {
		this.Remove( id );
		const geometry = CsScene.Geometry( shape );
		const parameters = { color: CsScene.Srgb( color ) };
		const material = shading === "Basic"
			? CsScene.Unlit( parameters )
			: new MeshLambertNodeMaterial( parameters );
		const compile = this._options.Compile;
		const mesh = new Mesh( geometry, compile ? this.Fallback : material );

		this._entities.set( id, mesh );
		this._materials.set( id, material );
		this.Scene.add( mesh );
		this.SetPose( id, pose );
		if ( compile ) {
			// compiled on a mesh of its own (the entity keeps being drawn),
			// one at a time: three.js's compileAsync can't run two at once.
			// A compile that fails gives the material anyway - it compiles
			// when first drawn, as without this.
			const Own = (): void => {
				if ( this._entities.get( id ) === mesh ) {
					mesh.material = material;
				}
			};

			this._compiling = this._compiling
				.then( () => compile( new Mesh( geometry, material ) ) )
				.then( Own, Own );
		}
	}

	/** The compiles in turn: the last one queued. */
	private _compiling: Promise<void> = Promise.resolve();

	/** Resolves once every material queued so far has compiled. */
	public get Compiled(): Promise<void> {
		return this._compiling;
	}

	/** Whether an entity is drawn with its own material (not the fallback). */
	public Ready( id: number ): boolean {
		return this._entities.get( id )?.material === this._materials.get( id );
	}

	public Has( id: number ): boolean {
		return this._entities.has( id );
	}

	public SetPose( id: number, pose: CsPose ): void {
		const mesh = this._entities.get( id );

		mesh?.position.set( pose[0], pose[1], pose[2] );
		mesh?.quaternion.set( pose[3], pose[4], pose[5], pose[6] );
	}

	public SetVisible( id: number, visible: boolean ): void {
		const mesh = this._entities.get( id );

		if ( mesh ) {
			mesh.visible = visible;
		}
	}

	public SetColor( id: number, color: Tuple3 ): void {
		this._materials.get( id )?.color.setRGB( ...color, SRGBColorSpace );
	}

	public Remove( id: number ): void {
		const mesh = this._entities.get( id );

		if ( !mesh ) {
			return;
		}
		this.Scene.remove( mesh );
		mesh.geometry.dispose();
		this._materials.get( id )!.dispose();
		this._entities.delete( id );
		this._materials.delete( id );
	}

	public Clear(): void {
		for ( const id of [ ...this._entities.keys() ] ) {
			this.Remove( id );
		}
	}

	/**
	 * A colour as the engine gives it: sRGB (as Babylon.js takes it), turned
	 * into three.js's linear working space - else it would come out washed
	 * out.
	 */
	private static Srgb( [ r, g, b ]: Tuple3 ): Color {
		return new Color().setRGB( r, g, b, SRGBColorSpace );
	}

	/**
	 * A colour as it is, whatever lights there are (three.js's node Basic
	 * material takes the scene's ambient and hemisphere lights; this doesn't).
	 */
	public static Unlit(
		parameters: { color: Color; },
	): MeshBasicNodeMaterial {
		const material = new MeshBasicNodeMaterial( parameters );

		material.lights = false;
		return material;
	}

	private static Geometry( shape: CsShape ): BufferGeometry {
		switch ( shape.Kind ) {
			case "Box":
				return new BoxGeometry( ...shape.Size );
			case "Sphere":
				return new SphereGeometry( shape.Diameter / 2, 24, 16 );
			case "Capsule":
				return new CapsuleGeometry(
					shape.Radius,
					Math.max( 0, shape.Height - 2 * shape.Radius ),
					8,
					16,
				);
			case "Cylinder":
				return new CylinderGeometry(
					shape.Diameter / 2,
					shape.Diameter / 2,
					shape.Height,
					24,
				);
		}
	}
}
