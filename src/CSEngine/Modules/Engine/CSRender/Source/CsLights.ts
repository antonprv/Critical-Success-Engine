// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	Color,
	DirectionalLight,
	HemisphereLight,
	PointLight,
	SRGBColorSpace,
	SpotLight,
	Quaternion,
	Vector3,
	type Light,
	type PerspectiveCamera,
	type Scene,
} from "three/webgpu";
import { CSMShadowNode } from "three/addons/csm/CSMShadowNode.js";

type Tuple3 = [number, number, number];

interface LightColour {
	/** sRGB, as the engine gives colours (white if not given). */
	Color?: Tuple3;
	/** three.js's units: lux for the sun, candela for point and spot lights. */
	Intensity?: number;
	/** Point and spot lights: whether they cast shadows (not on WebGL1). */
	Shadows?: boolean;
}

/** A light of the scene besides the sky light and the sun. */
export type CsLight = LightColour & (
	| { Kind: "Directional"; Direction: Tuple3; }
	/** Range: where the light ends (0: it fades with distance alone). */
	| { Kind: "Point"; Position: Tuple3; Range?: number; }
	/** Angle: the cone's half-angle, radians; Penumbra: 0 hard to 1 soft. */
	| {
		Kind: "Spot";
		Position: Tuple3;
		Direction: Tuple3;
		Angle: number;
		Penumbra?: number;
		Range?: number;
	}
);

/** The sun's shadows: cascades over the view (cascaded shadow maps). */
export interface CsShadows {
	/** How many maps split the view, near to far (1 to 4). */
	Cascades?: number;
	/** Each map's size in texels. */
	MapSize?: number;
	/** How far from the camera shadows are drawn. */
	Far?: number;
}

/** How far behind what it lights a directional light is put. */
const SunDistance = 50;

/**
 * Forward's light budget: point and spot lights drawn at once
 * (CsLights.Select).
 */
export const MaxForwardLights = 8;

const _forward = /*@__PURE__*/ new Vector3();
const _rotation = /*@__PURE__*/ new Quaternion();

function Srgb( color: Tuple3 = [ 1, 1, 1 ] ): Color {
	return new Color().setRGB( ...color, SRGBColorSpace );
}

/**
 * The scene's light: a sky light (hemisphere), a sun (directional, the one
 * with cascaded shadows) and lights added by id - directional, point, spot.
 */
export class CsLights {
	public readonly Sky = new HemisphereLight(
		0xffffff,
		0x40404d,
		0.65 * Math.PI,
	);

	public readonly Sun = new DirectionalLight( 0xffffff, 0.7 * Math.PI );

	private readonly _lights = new Map<number, Light>();

	/** The lights their entities hide (never drawn, whatever Select says). */
	private readonly _hidden = new Set<Light>();

	private _cascades: CSMShadowNode | null = null;

	public constructor(
		private readonly _scene: Scene,
		private readonly _camera: PerspectiveCamera,
		private readonly _basis?: "blender",
	) {
		if ( _basis === "blender" ) {
			this.Sky.position.set( 0, 0, 1 );
			this.SetSun( [-0.4, 0.5, -1] );
		} else {
			this.SetSun( [-0.4, -1, -0.5] );
		}
		this._scene.add( this.Sky, this.Sun, this.Sun.target );
	}

	public get Count(): number {
		return this._lights.size;
	}

	/** Whether the sun casts shadows. */
	public get Shadows(): boolean {
		return this.Sun.castShadow;
	}

	/** The sky light: its colour above, below, and how bright. */
	public SetSky( sky: Tuple3, ground: Tuple3, intensity: number ): void {
		this.Sky.color = Srgb( sky );
		this.Sky.groundColor = Srgb( ground );
		this.Sky.intensity = intensity;
	}

	/** The sun: the way it shines (it needn't be of length 1). */
	public SetSun(
		direction: Tuple3,
		color?: Tuple3,
		intensity?: number,
	): void {
		CsLights.AimInternal( this.Sun, [ 0, 0, 0 ], direction );
		if ( color ) {
			this.Sun.color = Srgb( color );
		}
		if ( intensity !== undefined ) {
			this.Sun.intensity = intensity;
		}
	}

	/** The sun's shadows, over cascades; null: none. */
	public SetShadows( shadows: CsShadows | null ): void {
		this._cascades?.dispose();
		this._cascades = null;
		this.Sun.castShadow = shadows !== null;
		if ( !shadows ) {
			return;
		}
		const shadow = this.Sun.shadow;
		const size = shadows.MapSize ?? 2048;

		shadow.mapSize.set( size, size );
		shadow.camera.near = 0.5;
		shadow.camera.far = SunDistance * 4;
		shadow.bias = -0.0005;
		shadow.normalBias = 0.02;
		this._cascades = new CSMShadowNode( this.Sun, {
			cascades: Math.min( 4, Math.max( 1, shadows.Cascades ?? 3 ) ),
			maxFar: shadows.Far ?? 60,
			mode: "practical",
			lightMargin: SunDistance,
		} );
		this._cascades.fade = true;
		shadow.shadowNode = this._cascades;
	}

	/** The cascades follow a change of the camera's projection. */
	public CameraChanged(): void {
		if ( this._cascades?.camera ) {
			this._cascades.updateFrustums();
		}
	}

	/** A light by id (one already there is replaced). */
	public Add( id: number, light: CsLight ): void {
		this.Remove( id );
		const made = CsLights.MakeInternal( light );

		made.color = Srgb( light.Color );
		if ( light.Intensity !== undefined ) {
			made.intensity = light.Intensity;
		}
		made.castShadow = light.Kind !== "Directional"
			&& light.Shadows === true;
		this._lights.set( id, made );
		this._scene.add( made );
		if ( made instanceof DirectionalLight || made instanceof SpotLight ) {
			this._scene.add( made.target );
		}
	}

	/** The point lights added (the SDF world's march lights itself by them). */
	public get Points(): PointLight[] {
		return [ ...this._lights.values() ].filter(
			( light ) => light instanceof PointLight,
		);
	}

	public Has( id: number ): boolean {
		return this._lights.has( id );
	}

	/**
	 * A light where an entity is: a point light at its position, a spot
	 * light there shining along its forward (+Y in Blender, legacy -Z).
	 */
	/**
	 * The pose at `at` of `pose` ([x, y, z, qx, qy, qz, qw]: read in place).
	 */
	public SetPose( id: number, pose: ArrayLike<number>, at = 0 ): void {
		const light = this._lights.get( id );

		if ( !light ) {
			return;
		}
		light.position.set( pose[at]!, pose[at + 1]!, pose[at + 2]! );
		if ( light instanceof SpotLight ) {
			_forward.set( 0, this._basis === "blender" ? 1 : 0, this._basis === "blender" ? 0 : -1 )
				.applyQuaternion(
					_rotation.set(
						pose[at + 3]!, pose[at + 4]!, pose[at + 5]!,
						pose[at + 6]!,
					),
				);
			light.target.position.copy( light.position ).add( _forward );
			light.target.updateMatrixWorld();
		}
	}

	/**
	 * Shown or hidden as its entity is (Forward draws only the most
	 * significant, Select).
	 */
	public SetVisible( id: number, visible: boolean ): void {
		const light = this._lights.get( id );

		if ( light ) {
			this._hidden[visible ? "delete" : "add"]( light );
			light.visible = visible;
		}
	}

	/** Its colour (sRGB, as the engine gives colours). */
	public SetColor( id: number, color: Tuple3 ): void {
		this._lights.get( id )?.color.copy( Srgb( color ) );
	}

	/**
	 * Point and spot lights their entities show (CsRenderer's Auto lighting
	 * counts them).
	 */
	public get LocalShown(): number {
		return this.CollectLocalInternal().length;
	}

	/**
	 * The point and spot lights shown, into a kept array (asked every frame:
	 * nothing is made - no iterator, no copy).
	 */
	private CollectLocalInternal(): Array<PointLight | SpotLight> {
		this._local.length = 0;
		this._lights.forEach( this._collect );
		return this._local;
	}

	private readonly _local: Array<PointLight | SpotLight> = [];

	private readonly _collect = ( light: Light ): void => {
		if ( ( light instanceof PointLight || light instanceof SpotLight )
			&& !this._hidden.has( light ) ) {
			this._local.push( light );
		}
	};

	/**
	 * Forward's light budget: of the point and spot lights shown, the `max`
	 * most significant for a viewer at `eye` - intensity over the square of
	 * the distance, nothing past a light's range - are drawn, the others
	 * not (null: all of them, as Forward+ draws them). With `max` of them
	 * or more, always `max`: the shaders keep their number of lights.
	 */
	public Select( eye: Vector3, max: number | null ): void {
		const local = this.CollectLocalInternal();

		if ( max === null || local.length <= max ) {
			for ( let i = 0; i < local.length; i++ ) {
				local[i]!.visible = true;
			}
			return;
		}
		const weights = this._weights;
		const order = this._order;

		weights.length = local.length;
		order.length = local.length;
		for ( let i = 0; i < local.length; i++ ) {
			const light = local[i]!;
			const d2 = light.position.distanceToSquared( eye );

			weights[i] = light.distance > 0
				&& d2 > light.distance * light.distance
				? 0
				: light.intensity / Math.max( d2, 1 );
			order[i] = i;
		}
		// the most significant first (a kept comparator: nothing made)
		order.sort( this._byWeight );
		for ( let rank = 0; rank < order.length; rank++ ) {
			local[order[rank]!]!.visible = rank < max;
		}
	}

	/** Select's scratch: the weights of the lights, their order by it. */
	private readonly _weights: number[] = [];

	private readonly _order: number[] = [];

	private readonly _byWeight = ( a: number, b: number ): number => (
		this._weights[b]! - this._weights[a]!
	);

	public Remove( id: number ): void {
		const light = this._lights.get( id );

		if ( !light ) {
			return;
		}
		this._scene.remove( light );
		if ( light instanceof DirectionalLight || light instanceof SpotLight ) {
			this._scene.remove( light.target );
		}
		light.dispose();
		this._hidden.delete( light );
		this._lights.delete( id );
	}

	public Clear(): void {
		for ( const id of [ ...this._lights.keys() ] ) {
			this.Remove( id );
		}
	}

	private static MakeInternal( light: CsLight ): Light {
		switch ( light.Kind ) {
			case "Directional": {
				const made = new DirectionalLight();

				CsLights.AimInternal( made, [ 0, 0, 0 ], light.Direction );
				return made;
			}
			case "Point": {
				const made = new PointLight( 0xffffff, 1, light.Range ?? 0 );

				made.position.set( ...light.Position );
				return made;
			}
			case "Spot": {
				const made = new SpotLight(
					0xffffff,
					1,
					light.Range ?? 0,
					light.Angle,
					light.Penumbra ?? 0,
				);

				CsLights.AimInternal( made, light.Position, light.Direction, 1 );
				return made;
			}
		}
	}

	/**
	 * A light shining `direction` at `at`: a directional one put far behind it
	 * (its shadows need a place), a spot one at `at`, its target ahead.
	 */
	private static AimInternal(
		light: DirectionalLight | SpotLight,
		at: Tuple3,
		direction: Tuple3,
		distance = -SunDistance,
	): void {
		const [ x, y, z ] = direction;
		const length = Math.hypot( x, y, z ) || 1;
		const step: Tuple3 = [ x / length, y / length, z / length ];

		if ( light instanceof SpotLight ) {
			light.position.set( ...at );
			light.target.position.set(
				at[0] + step[0] * distance,
				at[1] + step[1] * distance,
				at[2] + step[2] * distance,
			);
		} else {
			light.target.position.set( ...at );
			light.position.set(
				at[0] + step[0] * distance,
				at[1] + step[1] * distance,
				at[2] + step[2] * distance,
			);
		}
		light.target.updateMatrixWorld();
	}
}
