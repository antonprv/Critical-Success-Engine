// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// Code of guide 03 (docs/en/guides/03-components.md).

// <<imports
import { Crossings } from "@cse/datastream";
import { FMath } from "@cse/fastmath";
import { Component } from "../Engine/Core/Component";
import { CollisionLayer } from "../Engine/Core/CollisionLayer";
import { Comp, Ent } from "../Engine/Core/EntityManifest";
import { Despawn, EntityPool } from "../Engine/Core/EntityPool";
import { MeshForShape, Shapes } from "../Engine/Core/Shapes";
import { CameraComponent } from "../Engine/Components/Camera/CameraComponent";
import { MeshRenderer } from "../Engine/Components/MeshRenderer";
import { RigidBody } from "../Engine/Components/Physics/PhysicsBodies";
import { Vec3, type Vec3Tuple } from "../Engine/Math/Vec3";
import { LegacyToBlenderVector } from "../Engine/Math/WorldBasis";
import type { InputService } from "../Engine/Services/InputService";
import type { UiService } from "../Engine/Services/UiService";
// >>

// <<hover
/**
 * Bobs up and down forever. A purely script-driven entity: no physics, just a
 * Transform written every frame.
 */
export class Hover extends Component {
	public Amplitude = 0.5;

	public Speed = 2;

	private _baseY = 0;

	public override Start(): void {
		this._baseY = this.LegacyTransform.Position.Y;
	}

	public override Update( _dt: number ): void {
		this.LegacyTransform.Position.Y = this._baseY + FMath.FastSin(
			this.Engine.Time.Elapsed * this.Speed,
		) * this.Amplitude;
	}
}
// >>

// <<lifetime
/**
 * Removes its entity after `Seconds` - back to its pool if it came from one.
 */
export class Lifetime extends Component {
	public Seconds = 3;

	private _age = 0;

	public override OnEnable(): void {
		this._age = 0;
	}

	public override Update( dt: number ): void {
		this._age += dt;
		if ( this._age >= this.Seconds ) {
			Despawn( this.Entity );
		}
	}
}
// >>

// <<initial-velocity
/**
 * Gives the rigid body a starting velocity once the body exists - and again
 * each time the entity is reused.
 */
export class InitialVelocity extends Component {
	public static ToNativeSceneProps(
		props: Readonly<Record<string, unknown>>,
	): Record<string, unknown> {
		const velocity = props["Velocity"] as Vec3Tuple | undefined;

		return velocity
			? { ...props, Velocity: LegacyToBlenderVector( velocity ) }
			: { ...props };
	}

	public Velocity: Vec3Tuple = [0, 0, 0];

	public override Start(): void {
		this.Launch();
	}

	public override OnEnable(): void {
		this.Launch();
	}

	private Launch(): void {
		this.Entity.RequireComponent( RigidBody )
			.SetLinearVelocity( Vec3.FromTuple( this.Velocity ) );
	}
}
// >>

// <<ball-gun
/**
 * Click to throw a ball where the camera looks. Balls come from a pool and go
 * back to it after 10 seconds.
 */
export class BallGun extends Component {
	public Speed = 15;

	public MaxBalls = 16;

	private _balls: EntityPool | null = null;

	public override OnInputUpdate( input: InputService ): void {
		if ( !input.ActionJustPressed( "Fire" ) ) {
			return;
		}

		const camera = this.Engine.World.FindByName( "Camera" )
			?.GetComponent( CameraComponent );

		if ( !camera ) {
			return;
		}

		const forward = camera.GetForwardDirection();
		// Only pool placement still uses version 1.
		const direction = new Vec3( forward.X, forward.Z, -forward.Y );
		this._balls ??= new EntityPool(
			this.Engine.World,
			BallGun.Ball,
			{ MaxSize: this.MaxBalls },
		);
		this._balls.Acquire(
			camera.LegacyTransform.Position.Add( direction.Mul( 1.5 ) ),
			( ball ) => {
				ball.RequireComponent( InitialVelocity ).Velocity =
					forward.Mul( this.Speed ).ToTuple();
			},
		);
	}

	private static Ball() {
		const shape = Shapes.Sphere( 0.3 );

		return Ent( "Thrown Ball", [
			Comp(
				MeshRenderer,
				{ Mesh: MeshForShape( shape ), Color: [1, 0.5, 0.2] },
			),
			Comp(
				RigidBody,
				{ Shape: shape, Mass: 1, Layer: CollisionLayer.Prop },
			),
			Comp( InitialVelocity ),
			Comp( Lifetime, { Seconds: 10 } ),
		] );
	}
}
// >>

// <<fps-counter
/** HUD line with the frame rate. */
export class FpsCounter extends Component {
	public override OnUIUpdate( ui: UiService, dt: number ): void {
		if ( dt > 0 ) {
			ui.SetHud( "fps", `FPS: ${ ( 1 / dt ).toFixed( 0 ) }` );
		}
	}
}
// >>

// <<crossings-hud
/** HUD line with what crossed to C# and back in the last frame. */
export class CrossingsHud extends Component {
	private _last = Crossings.Count;

	public override OnUIUpdate( ui: UiService ): void {
		const crossed = Crossings.Count - this._last;

		ui.SetHud( "crossings", `C#: ${ crossed } a frame` );
		this._last = Crossings.Count;
	}
}
// >>

// <<follow-name
/** Finding other entities: by name, and talking to their components. */
export class Greeter extends Component {
	public TargetName = "Player";

	public override Start(): void {
		const target = this.Engine.World.FindByName( this.TargetName );

		if ( !target ) {
			this.Engine.Ui.Toast(
				`${ this.Entity.Name }: nobody called "${ this.TargetName }" `
					+ "here",
			);
			return;
		}
		this.Engine.Ui.Toast(
			`${ this.Entity.Name } sees ${ target.Name } `
				+ `at ${ target.LegacyTransform.Position.ToString() }`,
		);
	}
}
// >>
