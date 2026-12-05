// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// Code of guide 03 (docs/en/guides/03-components.md).

// <<imports
import { Crossings } from "@cse/datastream";
import { FMath } from "@cse/fastmath";
import { CComponent } from "../Engine/Core/Component";
import { ECollisionLayer } from "../Engine/Core/CollisionLayer";
import { Comp, Ent } from "../Engine/Core/EntityManifest";
import { Despawn, CSEntityPool } from "../Engine/Core/EntityPool";
import { MeshForShape, Shapes } from "../Engine/Core/Shapes";
import { CameraComponent } from "../Engine/Components/Camera/CameraComponent";
import { MeshRenderer } from "../Engine/Components/MeshRenderer";
import { RigidBody } from "../Engine/Components/Physics/PhysicsBodies";
import { FVec3, type FVec3Tuple } from "../Engine/Math/Vec3";
import { LegacyToBlenderVector } from "../Engine/Math/WorldBasis";
import type { CSInputService } from "../Engine/Services/InputService";
import type { CSUiService } from "../Engine/Services/UiService";
// >>

// <<hover
/**
 * Bobs up and down forever. A purely script-driven entity: no physics, just a
 * Transform written every frame.
 */
export class CHover extends CComponent {
	public Amplitude = 0.5;

	public Speed = 2;

	private _baseZ = 0;

	public override Start(): void {
		this._baseZ = this.Transform.Position.Z;
	}

	public override Update( _dt: number ): void {
		this.Transform.Position.Z = this._baseZ + FMath.FastSin(
			this.Engine.Time.Elapsed * this.Speed,
		) * this.Amplitude;
	}
}
// >>

// <<lifetime
/**
 * Removes its entity after `Seconds` - back to its pool if it came from one.
 */
export class CLifetime extends CComponent {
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
export class CInitialVelocity extends CComponent {
	public static ToNativeSceneProps(
		props: Readonly<Record<string, unknown>>,
	): Record<string, unknown> {
		const velocity = props["Velocity"] as FVec3Tuple | undefined;

		return velocity
			? { ...props, Velocity: LegacyToBlenderVector( velocity ) }
			: { ...props };
	}

	public Velocity: FVec3Tuple = [0, 0, 0];

	public override Start(): void {
		this.LaunchInternal();
	}

	public override OnEnable(): void {
		this.LaunchInternal();
	}

	private LaunchInternal(): void {
		this.Entity.RequireComponent( RigidBody )
			.SetLinearVelocity( FVec3.FromTuple( this.Velocity ) );
	}
}
// >>

// <<ball-gun
/**
 * Click to throw a ball where the camera looks. Balls come from a pool and go
 * back to it after 10 seconds.
 */
export class CBallGun extends CComponent {
	public Speed = 15;

	public MaxBalls = 16;

	/** The action that throws a ball. */
	public FireAction = "Fire";

	private _balls: CSEntityPool | null = null;

	public override OnInputUpdate( input: CSInputService ): void {
		if ( !input.ActionJustPressed( this.FireAction ) ) {
			return;
		}

		const camera = this.Engine.World.FindByName( "Camera" )
			?.GetComponent( CameraComponent );

		if ( !camera ) {
			return;
		}

		const forward = camera.GetForwardDirection();
		this._balls ??= new CSEntityPool(
			this.Engine.World,
			CBallGun.BallInternal,
			{ MaxSize: this.MaxBalls },
		);
		this._balls.Acquire(
			camera.Transform.Position.Add( forward.Mul( 1.5 ) ),
			( ball ) => {
				ball.RequireComponent( CInitialVelocity ).Velocity =
					forward.Mul( this.Speed ).ToTuple();
			},
		);
	}

	private static BallInternal() {
		const shape = Shapes.Sphere( 0.3 );

		return Ent( "Thrown Ball", [
			Comp(
				MeshRenderer,
				{ Mesh: MeshForShape( shape ), Color: [1, 0.5, 0.2] },
			),
			Comp(
				RigidBody,
				{ Shape: shape, Mass: 1, Layer: ECollisionLayer.Prop },
			),
			Comp( CInitialVelocity ),
			Comp( CLifetime, { Seconds: 10 } ),
		] );
	}
}
// >>

// <<fps-counter
/** HUD line with the frame rate. */
export class CFpsCounter extends CComponent {
	public override OnUIUpdate( ui: CSUiService, dt: number ): void {
		if ( dt > 0 ) {
			ui.SetHud( "fps", `FPS: ${ ( 1 / dt ).toFixed( 0 ) }` );
		}
	}
}
// >>

// <<crossings-hud
/** HUD line with what crossed to C# and back in the last frame. */
export class CCrossingsHud extends CComponent {
	private _last = Crossings.Count;

	public override OnUIUpdate( ui: CSUiService ): void {
		const crossed = Crossings.Count - this._last;

		ui.SetHud( "crossings", `C#: ${ crossed } a frame` );
		this._last = Crossings.Count;
	}
}
// >>

// <<follow-name
/** Finding other entities: by name, and talking to their components. */
export class CGreeter extends CComponent {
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
				+ `at ${ target.Transform.Position.ToString() }`,
		);
	}
}
// >>

/** @deprecated Use CHover. */
export { CHover as Hover };

/** @deprecated Use CLifetime. */
export { CLifetime as Lifetime };

/** @deprecated Use CInitialVelocity. */
export { CInitialVelocity as InitialVelocity };

/** @deprecated Use CBallGun. */
export { CBallGun as BallGun };

/** @deprecated Use CFpsCounter. */
export { CFpsCounter as FpsCounter };

/** @deprecated Use CCrossingsHud. */
export { CCrossingsHud as CrossingsHud };

/** @deprecated Use CGreeter. */
export { CGreeter as Greeter };
