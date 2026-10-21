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
	MeshLambertMaterial,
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

	public constructor() {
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
	): void {
		this.Remove( id );
		const mesh = new Mesh(
			CsScene.Geometry( shape ),
			new MeshLambertMaterial( { color: CsScene.Srgb( color ) } ),
		);

		this._entities.set( id, mesh );
		this.Scene.add( mesh );
		this.SetPose( id, pose );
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
		const mesh = this._entities.get( id );

		( mesh?.material as MeshLambertMaterial | undefined )?.color
			.setRGB( ...color, SRGBColorSpace );
	}

	public Remove( id: number ): void {
		const mesh = this._entities.get( id );

		if ( !mesh ) {
			return;
		}
		this.Scene.remove( mesh );
		mesh.geometry.dispose();
		( mesh.material as MeshLambertMaterial ).dispose();
		this._entities.delete( id );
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
