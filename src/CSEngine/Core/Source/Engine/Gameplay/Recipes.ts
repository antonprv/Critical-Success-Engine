// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// Small, self-contained examples from guide 08 (docs/en/guides/08-recipes.md).
// Each one is a normal component - copy the ones you need into your own
// scripts.

import { FMath } from "@cse/fastmath";
import { ECollisionLayer } from "../Core/CollisionLayer";
import { CComponent } from "../Core/Component";
import { Comp, Ent } from "../Core/EntityManifest";
import type { CSEntity } from "../Core/Entity";
import { MeshForShape, Shapes } from "../Core/Shapes";
import { MeshRenderer } from "../Components/MeshRenderer";
import { CMoverComponent } from "../Components/Mover/MoverComponent";
import {
	CSDoom3FrictionTrait, CSDoom3GroundAccelTrait, CSGravityTrait, CSJumpTrait,
	CSStrafeAirControlTrait,
} from "../Components/Mover/Traits/Traits";
import {
	CSMovementTrait,
	type IMovementTrait,
	type FMovementContext,
} from "../Components/Mover/MovementTypes";
import { CCharacterBody } from "../Components/Physics/CharacterBody";
import { CRigidBody } from "../Components/Physics/PhysicsBodies";
import { CTriggerArea } from "../Components/Physics/TriggerAreas";
import { FVec3, type FVec3Tuple } from "../Math/Vec3";
import { LegacyToBlenderVector } from "../Math/WorldBasis";
import type { CSInputService } from "../Services/InputService";

/**
 * A sliding door: rises while the player is within `TriggerDistance`, sinks
 * back otherwise. Put it on an entity with a KinematicBody, listed BEFORE the
 * KinematicBody (it moves the Transform, the body then reports that pose to the
 * physics world).
 */
export class CDoor extends CComponent {
	public PlayerName = "Player";

	public TriggerDistance = 4;

	public OpenHeight = 3;

	public Speed = 3;

	private _closedZ = 0;

	private _player: CSEntity | undefined;

	public override Start(): void {
		this._closedZ = this.Transform.Position.Z;
	}

	public override OnPhysicsUpdate( dt: number ): void {
		this._player ??= this.Engine.World.FindByName( this.PlayerName );
		if ( !this._player ) {
			return;
		}

		const position = this.Transform.Position;
		const near = position.DistanceTo(
			this._player.Transform.Position,
		) < this.TriggerDistance;
		const target = this._closedZ + ( near ? this.OpenHeight : 0 );

		const maxStep = this.Speed * dt;
		const z = position.Z + FMath.Max(
			-maxStep,
			FMath.Min( maxStep, target - position.Z ),
		);
		position.Z = z;
	}
}

/**
 * Drops a physics crate above this entity every few seconds; once `MaxCrates`
 * exist, the oldest one disappears.
 */
export class CCrateSpawner extends CComponent {
	public IntervalSeconds = 2;

	public MaxCrates = 10;

	public CrateSize = 0.6;

	private _timer = 0;

	private _crates: CSEntity[] = [];

	public override Update( dt: number ): void {
		this._timer += dt;
		if ( this._timer < this.IntervalSeconds ) {
			return;
		}
		this._timer = 0;

		this._crates = this._crates.filter( ( crate ) => !crate.IsDestroyed );
		if ( this._crates.length >= this.MaxCrates ) {
			this._crates.shift()!.Destroy();
		}

		const shape = Shapes.Box(
			this.CrateSize,
			this.CrateSize,
			this.CrateSize,
		);
		const origin = this.Transform.Position;
		const jitter = ( Math.random() - 0.5 ) * 0.5;

		this._crates.push( this.Engine.World.Spawn( Ent(
			"Crate",
			[
				Comp(
					MeshRenderer,
					{ Mesh: MeshForShape( shape ), Color: [0.75, 0.55, 0.3] },
				),
				Comp(
					CRigidBody,
					{ Shape: shape, Mass: 1, Layer: ECollisionLayer.Prop },
				),
			],
			{
				coordinateVersion: 2,
				position: [origin.X + jitter, origin.Y - jitter, origin.Z],
			},
		) ) );
	}
}

/**
 * Sends the player back to a spawn point when they get closer than `Radius`
 * (move this entity with PlatformMover for a patrol).
 */
export class CHazard extends CComponent {
	public static ToNativeSceneProps(
		props: Readonly<Record<string, unknown>>,
	): Record<string, unknown> {
		const point = props["SpawnPoint"] as FVec3Tuple | undefined;

		return point
			? { ...props, SpawnPoint: LegacyToBlenderVector( point ) }
			: { ...props };
	}

	public PlayerName = "Player";

	public Radius = 1.2;

	public SpawnPoint: FVec3Tuple = [0, -8, 1.2];

	public override OnPhysicsUpdate(): void {
		const player = this.Engine.World.FindByName( this.PlayerName );

		if ( !player ) {
			return;
		}

		if ( this.Transform.Position.DistanceTo(
			player.Transform.Position,
		) >= this.Radius ) {
			return;
		}

		player.GetComponent( CCharacterBody )
			?.Teleport( FVec3.FromTuple( this.SpawnPoint ) );
		this.Engine.Ui.Toast( "Ouch!" );
	}
}

/**
 * Extra jumps in mid-air. Traits are small objects the mover runs in list order
 * every physics step; this one only acts when a jump was requested this tick,
 * nobody else consumed it (`ctx.JumpConsumed`) and we are airborne.
 */
export class CSDoubleJumpTrait extends CSMovementTrait {
	public MaxAirJumps = 1;

	private _airJumpsLeft = 0;

	public override Process(
		ctx: FMovementContext,
		velocity: FVec3,
		_delta: number,
	): void {
		if ( ctx.IsOnFloor ) {
			this._airJumpsLeft = this.MaxAirJumps;
			return;
		}
		if ( !ctx.JumpRequested
			|| ctx.JumpConsumed
			|| this._airJumpsLeft <= 0 ) {
			return;
		}

		this._airJumpsLeft--;
		velocity.Z = FMath.Sqrt(
			2 * FMath.Max( 0.0001, -ctx.Gravity.Z ) * ctx.Profile.JumpHeight,
		);
		ctx.JumpConsumed = true;
	}
}

/** @deprecated Use CSDoubleJumpTrait. */
export { CSDoubleJumpTrait as DoubleJumpTrait };

/**
 * The QuakeStrafeDoom2016 preset's traits plus a double jump. Use it with
 * `InitialMode: MovementPreset.Custom`.
 */
export class CDoubleJumpMover extends CMoverComponent {
	protected override GetCustomTraits(): IMovementTrait[] {
		return [
			new CSGravityTrait(),
			new CSJumpTrait(),
			new CSDoubleJumpTrait(),
			new CSDoom3FrictionTrait(),
			new CSDoom3GroundAccelTrait(),
			new CSStrafeAirControlTrait(),
		];
	}
}

/**
 * Launch pad: anything with a mover that steps on it gets shot upwards.
 * Changing a character's Velocity from a trigger callback is fine: overlap
 * callbacks run inside the physics step, right before every OnPhysicsUpdate -
 * which is exactly where the mover reads its velocity.
 */
export class CLaunchPad extends CTriggerArea {
	public Speed = 14;

	protected override OnBodyEntered( body: CSEntity ): void {
		const mover = body.GetComponent( CMoverComponent );

		if ( mover ) {
			mover.Velocity.Z = this.Speed;
		}
	}
}

/**
 * Hold Left Shift to run faster. Works by scaling the mover's profile (the
 * profile is shared by all movement modes).
 */
export class CSprint extends CComponent {
	public Multiplier = 1.6;

	/** The input action that sprints (Shift, the left stick's click). */
	public Action = "Sprint";

	private _baseSpeed = 0;

	private _mover!: CMoverComponent;

	public override Start(): void {
		this._mover = this.Entity.RequireComponent( CMoverComponent );
		// the mover created its profile in Awake, which ran before every Start
		this._baseSpeed = this._mover.Profile!.MaxSpeed;
	}

	public override OnInputUpdate( input: CSInputService ): void {
		this._mover.Profile!.MaxSpeed = this._baseSpeed * ( input.IsActionDown(
			this.Action,
		) ? this.Multiplier : 1 );
	}
}

/** @deprecated Use the C-prefixed component names. */
export {
	CDoor as Door,
	CCrateSpawner as CrateSpawner,
	CHazard as Hazard,
	CDoubleJumpMover as DoubleJumpMover,
	CLaunchPad as LaunchPad,
	CSprint as Sprint,
};
