// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import { CSLogger } from "../../../Logging/Logger";
import { ECollisionLayer } from "../../Core/CollisionLayer";
import { FQuat } from "../../Math/Quat";
import { FVec3 } from "../../Math/Vec3";
import type { CSInputService } from "../../Services/InputService";
import type { CSUiService } from "../../Services/UiService";
import { CCameraComponent } from "../Camera/CameraComponent";
import { CCharacterBody } from "../Physics/CharacterBody";
import { CSMovementMotor } from "./MovementMotor";
import { CreateMovementPreset } from "./MovementPresets";
import {
	EMovementPreset, FMovementProfile,
	type IMovementProfile, type IMovementTrait, type FMovementContext,
} from "./MovementTypes";
import {
	CSDoom3AccelerateTrait, CSDoom3FrictionTrait, CSDoom3JumpTrait,
	CSGravityTrait, CSQuakeAirStrafeTrait,
} from "./Traits/Traits";

/**
 * Player movement (port of the Godot MoverComponent): input -> camera-relative
 * wish direction -> movement traits -> velocity -> the mover. With a built-in
 * preset the traits and the mover run **inside the physics step** in C#
 * (Physics.CharacterControllers): this component only sends the intent (wish,
 * jump, noclip) and reads the result, so the traits see the floor of that very
 * step. A Custom mode or an overridden BuildTraitsForPreset keeps the traits
 * here in TypeScript (Velocity -> MoveAndSlide, its result one step later;
 * change `Velocity` from OnPhysicsUpdate). The project actions are move,
 * Jump, Noclip and the five movement presets.
 */
/** The project actions that pick a movement preset. */
const PresetActions: readonly ( readonly [string, EMovementPreset] )[] = [
	["PresetQuake", EMovementPreset.Quake],
	["PresetRealistic", EMovementPreset.Realistic],
	["PresetHybrid", EMovementPreset.Hybrid],
	["PresetDoom3", EMovementPreset.Doom3],
	["PresetQuakeStrafe", EMovementPreset.QuakeStrafeDoom2016],
];

export class CMoverComponent extends CCharacterBody {
	public RotationSpeed = 6;

	public Profile: IMovementProfile | null = null;

	public InitialMode: EMovementPreset = EMovementPreset.QuakeStrafeDoom2016;

	public Doom3JumpTraitHeight = 90;

	public CameraName = "Camera";

	public NoclipSpeed = 10;

	/** The action that requests a jump. */
	public JumpAction = "Jump";

	/** The action that toggles flying through walls. */
	public NoclipAction = "Noclip";

	public ShowHud = true;

	/**
	 * A built-in preset moves inside the physics step (the default). Off: the
	 * traits run here and MoveAndSlide sends the velocity, one step later.
	 */
	public MoveInPhysics = true;

	private _motor!: CSMovementMotor;

	private readonly _context: FMovementContext = {
		WishDirection: new FVec3(),
		JumpRequested: false,
		JumpConsumed: false,
		Delta: 0,
		IsOnFloor: false,
		Gravity: new FVec3(),
		Profile: new FMovementProfile(),
	};

	private _currentMode = EMovementPreset.QuakeStrafeDoom2016;

	private _camera: CCameraComponent | undefined;

	private readonly _inputDirection = new FVec3();

	private bJumpRequested = false;

	private readonly _facing = FQuat.Identity();

	private bNoclipEnabled = false;

	private _savedLayer: number = ECollisionLayer.Character;

	/** The traits and the mover run in the physics step (a built-in preset). */
	private bIsInPhysics = false;

	/** The profile last given to the physics (sent again when it changes). */
	private _sentProfile = "";

	/**
	 * The velocity the physics gave in the last snapshot: when Velocity is
	 * not that any more, a script set it (a launch pad) and it is sent.
	 */
	private readonly _physicsVelocity = new FVec3();

	public get IsNoclip(): boolean {
		return this.bNoclipEnabled;
	}

	public get CurrentMode(): EMovementPreset {
		return this._currentMode;
	}

	/**
	 * Whether the movement runs inside the physics step (a built-in preset).
	 */
	public get MovesInPhysics(): boolean {
		return this.bIsInPhysics;
	}

	public override Awake(): void {
		super.Awake();

		if ( !this.Profile ) {
			// Same as the .tres the Godot Player prefab ships: a stock MProfile
			// with a slightly higher jump.
			const profile = new FMovementProfile();
			profile.JumpHeight = 1.8;
			this.Profile = profile;
		}

		this._currentMode = this.InitialMode;
		this._motor = new CSMovementMotor(
			this.BuildTraitsForPreset( this._currentMode ),
		);
	}

	public override Start(): void {
		const cameraEntity = this.Engine.World.FindByName( this.CameraName );
		this._camera = cameraEntity?.GetComponent( CCameraComponent );
		this.HandToPhysicsInternal();
	}

	//#region Hooks

	public override OnInputUpdate( input: CSInputService, _dt: number ): void {
		if ( input.ActionJustPressed( this.NoclipAction ) ) {
			this.SetNoclip( !this.bNoclipEnabled );
		}

		for ( const [name, preset] of PresetActions ) {
			if ( input.ActionJustPressed( name ) ) {
				this.SetMovementMode( preset );
			}
		}
	}

	public override OnPhysicsUpdate( dt: number ): void {
		if ( this.bIsInPhysics ) {
			this.HandleInputInternal();
			this.SendProfileIfChangedInternal();
			// a script that set Velocity (a launch pad, a knock-back) since the
			// snapshot: the physics carries on from it
			const changed = this.Velocity.DistanceTo(
				this._physicsVelocity,
			) > 0;
			this.Engine.Physics.SetCharacterIntent(
				this.Entity.Id, this._inputDirection, this.bJumpRequested,
				this.bNoclipEnabled, this.NoclipSpeed,
				changed ? this.Velocity : undefined,
			);
			this._physicsVelocity.CopyFrom( this.Velocity );
			this.DisplayRotationInternal( dt );
			return;
		}

		// The snapshot (OnPhysicsSync) already refreshed Velocity with the
		// plane-clipped result of the last move; the motor carries on from
		// that, not from its own pre-collision value.
		if ( this.HasMoveResult && !this.bNoclipEnabled ) {
			this._motor.Velocity.CopyFrom( this.Velocity );
		}

		this.HandleInputInternal();

		if ( this.bNoclipEnabled ) {
			this.SimulateNoclipInternal();
		}
		else {
			this.SimulateMovementInternal( dt );
		}

		this.DisplayRotationInternal( dt );
		this.MoveAndSlide( dt );
	}

	public override OnPhysicsSync(): void {
		super.OnPhysicsSync();
		if ( this.bIsInPhysics ) {
			this._physicsVelocity.CopyFrom( this.Velocity );
		}
	}

	public override OnUIUpdate( ui: CSUiService, _dt: number ): void {
		if ( !this.ShowHud ) {
			return;
		}

		// the lines are written again only when what they show changed (to a
		// tenth): a string a frame each is garbage for nothing
		const speed = FMath.Round(
			FMath.Length2( this.Velocity.X, this.Velocity.Y ) * 10,
		);
		const vertical = FMath.Round( this.Velocity.Z * 10 );
		const ground = this.IsOnFloor ? this.GroundEntityId : -1;
		const hud = this._hud;

		if ( hud.Mode !== this._currentMode || hud.Noclip !== this.bNoclipEnabled ) {
			hud.Mode = this._currentMode;
			hud.Noclip = this.bNoclipEnabled;
			ui.SetHud(
				"mover.mode",
				`Mode: ${
					EMovementPreset[this._currentMode]
				}${ this.bNoclipEnabled ? "  (NOCLIP)" : "" }`,
			);
		}
		if ( hud.Speed !== speed || hud.Vertical !== vertical ) {
			hud.Speed = speed;
			hud.Vertical = vertical;
			ui.SetHud(
				"mover.speed",
				`Speed: ${ ( speed / 10 ).toFixed( 1 ) } m/s   `
					+ `Vertical: ${ ( vertical / 10 ).toFixed( 1 ) }`,
			);
		}
		if ( hud.Ground !== ground ) {
			hud.Ground = ground;
			const entity = ground > 0
				? this.Engine.World.Get( ground )
				: undefined;

			ui.SetHud(
				"mover.floor",
				`Floor: ${ ground >= 0 ? entity?.Name ?? "yes" : "air" }`,
			);
		}
	}

	/** What the HUD shows now (NaN: not shown yet). */
	private readonly _hud = {
		Mode: Number.NaN, Noclip: false, Speed: Number.NaN,
		Vertical: Number.NaN,
		Ground: Number.NaN,
	};

	//#endregion

	//#region Noclip

	/**
	 * Noclip (Doom's IDCLIP): collisions off, no gravity/jump, fly along the
	 * camera direction (pitch included).
	 */
	public SetNoclip( enabled: boolean ): void {
		if ( this.bNoclipEnabled === enabled ) {
			return;
		}
		this.bNoclipEnabled = enabled;

		if ( enabled ) {
			this._savedLayer = this.Layer;
			this.Layer = ECollisionLayer.None;
			// Kill vertical momentum so the player doesn't float away.
			this.Velocity.Z = 0;
		} else {
			this.Layer = this._savedLayer;
			// Zero velocity so the player doesn't shoot off after landing.
			this.Velocity.Set( 0, 0, 0 );
			this._motor.Velocity.Set( 0, 0, 0 );
		}

		CSLogger.LogInfo( `Got noclip: ${ enabled ? "ON" : "OFF" }` );
	}

	private SimulateNoclipInternal(): void {
		// Direct velocity from input; no gravity, no jump, no traits.
		if ( this._inputDirection.IsNearlyZero() ) {
			this.Velocity.Set( 0, 0, 0 );
		}
		else {
			this.Velocity.CopyFrom(
				this._inputDirection.Normalized().Mul( this.NoclipSpeed ),
			);
		}
	}

	//#endregion

	//#region Input -> wish direction

	private HandleInputInternal(): void {
		const input = this.Engine.Input;
		const [ix, iy] = input.GetInputVector();
		this.bJumpRequested = input.ActionJustPressedPhysics(
			this.JumpAction,
		);

		const camera = this._camera;

		if ( this.bNoclipEnabled ) {
			if ( camera ) {
				// Both are unit vectors already: the camera only has yaw and
				// pitch (no roll, no scale).
				const forward = camera.GetForwardDirection();
				const right = camera.GetRightDirection();
				this._inputDirection.CopyFrom(
					right.Mul( ix ).Add( forward.Mul( -iy ) ),
				);
			} else {
				// no camera: fly in world XY only (forward is +Y, and W gives a
				// negative y)
				this._inputDirection.Set( ix, -iy, 0 );
			}
			return;
		}

		if ( !camera ) {
			// no camera: world axes, forward = +Y
			this._inputDirection.Set( ix, -iy, 0 );
			return;
		}

		// Normal: project the camera axes onto the horizontal plane. Looking
		// straight up or down leaves nothing of "forward" on the ground: then
		// W/S do nothing.
		const cf = camera.GetForwardDirection();
		cf.Z = 0;
		if ( !cf.IsNearlyZero() ) {
			cf.NormalizeInPlace();
		}

		// The right axis is horizontal and unit length whatever the pitch (yaw
		// and pitch only, no roll).
		const cr = camera.GetRightDirection();
		cr.Z = 0;

		this._inputDirection.CopyFrom( cr.Mul( ix ).Add( cf.Mul( -iy ) ) );
		this._inputDirection.Z = 0;
	}

	private SimulateMovementInternal( dt: number ): void {
		const ctx = this._context;
		ctx.WishDirection = this._inputDirection;
		ctx.JumpRequested = this.bJumpRequested;
		ctx.IsOnFloor = this.IsOnFloor;
		ctx.Gravity = this.Gravity;
		ctx.Delta = dt;
		ctx.Profile = this.Profile!;
		// reset each tick; the jump trait sets it when a jump fires
		ctx.JumpConsumed = false;

		this._motor.Simulate( dt, ctx );

		this.Velocity.CopyFrom( this._motor.Velocity );
	}

	/** Smoothly turns the visual capsule towards the movement direction. */
	private DisplayRotationInternal( dt: number ): void {
		if ( this._inputDirection.IsNearlyZero() ) {
			return;
		}

		// The body itself never rotates (identity basis), so world input ==
		// local input.
		const targetAngle = FMath.FastAtan2(
			-this._inputDirection.X,
			this._inputDirection.Y,
		);
		const target = FQuat.FromAxisAngle( FVec3.Up(), targetAngle );
		const smooth = FQuat.Slerp(
			this._facing,
			target,
			FMath.Min( 1, this.RotationSpeed * dt ),
		);

		this._facing.CopyFrom( smooth );
		this.Transform.Rotation.CopyFrom( smooth );
	}

	//#endregion

	//#region Presets

	public SetMovementMode( mode: EMovementPreset ): void {
		if ( this._currentMode === mode ) {
			return;
		}

		this._currentMode = mode;
		this._motor.SetTraits( this.BuildTraitsForPreset( mode ) );
		this.HandToPhysicsInternal();
		CSLogger.LogInfo( `Mode -> ${ EMovementPreset[mode] }` );
	}

	/**
	 * A built-in preset (the stock trait lists) moves in the physics step; a
	 * Custom mode or a subclass's own BuildTraitsForPreset stays here.
	 */
	private HandToPhysicsInternal(): void {
		const inPhysics = this.MoveInPhysics
			&& this._currentMode !== EMovementPreset.Custom
			&& this.BuildTraitsForPreset
				=== CMoverComponent.prototype.BuildTraitsForPreset;

		if ( !inPhysics && !this.bIsInPhysics ) {
			return;
		}
		if ( !inPhysics ) {
			this.Engine.Physics.SetCharacterMover( this.Entity.Id, null );
			this._motor.Velocity.CopyFrom( this.Velocity );
		}
		this.bIsInPhysics = inPhysics;
		this._sentProfile = "";
		if ( inPhysics ) {
			this.MovedByPhysics();
			this.SendProfileIfChangedInternal();
		}
	}

	/** The preset and profile to the physics, when they changed. */
	private SendProfileIfChangedInternal(): void {
		const p = this.Profile!;
		const profile = {
			GroundAcceleration: p.GroundAcceleration,
			MaxSpeed: p.MaxSpeed,
			GroundFriction: p.GroundFriction,
			AirAcceleration: p.AirAcceleration,
			AirMaxSpeed: p.AirMaxSpeed,
			AirControl: p.AirControl,
			JumpHeight: p.JumpHeight,
			JumpBufferTime: p.JumpBufferTime,
			CoyoteTime: p.CoyoteTime,
		};
		const key = `${ this._currentMode } ${ this.Doom3JumpTraitHeight } ${
			Object.values( profile ).join( " " )
		}`;

		if ( key === this._sentProfile ) {
			return;
		}
		this._sentProfile = key;
		this.Engine.Physics.SetCharacterMover( this.Entity.Id, {
			preset: this._currentMode,
			profile,
			doom3JumpHeightInches: this.Doom3JumpTraitHeight,
			layer: this.bNoclipEnabled ? this._savedLayer : this.Layer,
			mask: this.Mask,
			options: {
				maxSlideIterations: this.MaxSlideIterations,
				skinWidth: this.SkinWidth,
				maxFloorAngleDegrees: this.MaxFloorAngleDegrees,
				floorProbeDistance: this.FloorProbeDistance,
			},
		} );
	}

	/** Builds a mode's traits through the established override point. */
	protected BuildTraitsForPresetProtected(
		mode: EMovementPreset,
	): IMovementTrait[] {
		return this.BuildTraitsForPreset( mode );
	}

	/** Override point retained for subclasses and worker eligibility checks. */
	protected BuildTraitsForPreset( mode: EMovementPreset ): IMovementTrait[] {
		if ( mode === EMovementPreset.Custom ) {
			return this.GetCustomTraits();
		}

		const preset = CreateMovementPreset( mode );

		if ( !preset ) {
			return [];
		}

		const traits = preset.Build();

		if ( mode === EMovementPreset.Doom3 ) {
			for ( const trait of traits ) {
				if ( trait instanceof CSDoom3JumpTrait ) {
					trait.MaxJumpHeightInches = this.Doom3JumpTraitHeight;
				}
			}
		}
		return traits;
	}

	/**
	 * Override in a subclass (and set `InitialMode: MovementPreset.Custom`) to
	 * assemble your own trait list - see Game/Scripts/Recipes.ts.
	 */
	protected GetCustomTraits(): IMovementTrait[] {
		const jump = new CSDoom3JumpTrait();
		jump.MaxJumpHeightInches = this.Doom3JumpTraitHeight;
		return [
			jump,
			new CSDoom3FrictionTrait(),
			new CSDoom3AccelerateTrait(),
			new CSGravityTrait(),
			new CSQuakeAirStrafeTrait(),
		];
	}

	//#endregion
}

/** @deprecated Use the C-prefixed component names. */
export {
	CMoverComponent as MoverComponent,
};
