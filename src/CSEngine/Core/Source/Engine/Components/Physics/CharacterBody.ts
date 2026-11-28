// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	EPhysBodyType,
	EPhysObjectKind,
} from "../../../Workers/Common/CommonEnums";
import { ECollisionLayer } from "../../Core/CollisionLayer";
import { Shapes } from "../../Core/Shapes";
import { FQuat } from "../../Math/Quat";
import { FVec3 } from "../../Math/Vec3";
import { CPhysicsBody } from "./PhysicsBodies";

/**
 * Kinematic capsule character (port of Godot CharacterBody3D wrapper): set
 * `Velocity`, call `MoveAndSlide(dt)`, read `IsOnFloor`. The sweep runs in the
 * physics worker and its result arrives with the next snapshot, applied in
 * OnPhysicsSync, so scripts see the same sequence of values as with Godot's
 * synchronous call, one step later.
 */
export class CCharacterBody extends CPhysicsBody {
	/**
	 * Total capsule height including both caps (Godot CapsuleShape3D.Height);
	 * `Radius` is the cap/cylinder radius.
	 */
	public Radius = 0.5;

	public Height = 2;

	public MaxSlideIterations = 4;

	public SkinWidth = 0.015;

	/** Slopes steeper than this are walls, not floor. */
	public MaxFloorAngleDegrees = 46;

	public FloorProbeDistance = 0.08;

	/**
	 * Velocity in world space; the character moves by Velocity * dt on
	 * MoveAndSlide, sliding along what it hits.
	 */
	public readonly Velocity = new FVec3();

	public IsOnFloor = false;

	public readonly FloorNormal = FVec3.Up();

	/** Entity standing under the character (0 / undefined = none). */
	public GroundEntityId = 0;

	protected readonly BodyType = EPhysBodyType.Kinematic;

	protected override readonly ObjectKind = EPhysObjectKind.Character;

	/**
	 * Set once the first MoveAndSlide result has been received - before that,
	 * the physics state is just defaults.
	 */
	private _moveSent = false;

	private _hasResult = false;

	public constructor() {
		super();
		this.Layer = ECollisionLayer.Character;
		this.Mask = ECollisionLayer.All;
	}

	/** World gravity in Blender coordinates. */
	public get Gravity(): FVec3 {
		return this.Engine.Physics.Gravity;
	}

	/**
	 * True when at least one MoveAndSlide round trip has completed, i.e.
	 * Velocity/IsOnFloor are real simulation results.
	 */
	protected get HasMoveResult(): boolean {
		return this._hasResult;
	}

	public override Awake(): void {
		this.Shape = Shapes.Capsule( this.Radius, this.Height );
		super.Awake();
	}

	protected override CreateBody(): void {
		super.CreateBody();
		this.Engine.Physics.RegisterCharacter( this.Entity.Id );
		this.Transform.IsPhysicsDriven = true;
		this.Transform.PreviousPosition.CopyFrom(
			this.Transform.Position,
		);
	}

	public override OnPhysicsSync(): void {
		const body = this.BodyState;

		if ( body ) {
			this.Transform.PushPhysicsPose(
				body.Position,
				this.Transform.Rotation,
				this.Engine.Time.PhysicsStepCount,
			);
		}

		const state = this.Engine.Physics.GetCharacterState(
			this.Entity.Id,
		);

		if ( state && this._moveSent ) {
			this._hasResult = true;
			this.IsOnFloor = state.IsOnFloor;
			this.FloorNormal.CopyFrom( state.FloorNormal );
			this.GroundEntityId = state.GroundEntityId;

			// Feed the plane-clipped velocity back, same as id's
			// `current.velocity = clipVelocity` and Godot's own MoveAndSlide:
			// without this a wall/corner hit stops the position but leaves
			// Velocity pointing full-speed into the obstacle - the corner-stuck
			// bug.
			this.Velocity.CopyFrom( state.Velocity );
		}
	}

	/**
	 * Queues one move: Velocity * dt, sliding along anything hit. Call once per
	 * OnPhysicsUpdate. (Position is not changed immediately - see the class
	 * comment.)
	 */
	public MoveAndSlide( _dt: number ): void {
		this.Engine.Physics.MoveCharacter(
			this.Entity.Id,
			this.Velocity,
			this.Layer,
			this.Mask,
			{
				maxSlideIterations: this.MaxSlideIterations,
				skinWidth: this.SkinWidth,
				maxFloorAngleDegrees: this.MaxFloorAngleDegrees,
				floorProbeDistance: this.FloorProbeDistance,
			},
		);
		this._moveSent = true;
	}

	/**
	 * The character is moved by the physics itself (MoverComponent's built-in
	 * presets): its results arrive with every snapshot without MoveAndSlide.
	 */
	protected MovedByPhysics(): void {
		this._moveSent = true;
	}

	/**
	 * Teleport without sliding (respawn, cutscenes). Momentum is cleared too -
	 * otherwise a respawn after a long fall would keep the fall speed. Call it
	 * BEFORE the mover in the entity's component list (or from a script that
	 * runs earlier), so the mover starts its tick from the cleared velocity.
	 */
	public Teleport( position: FVec3 ): void {
		this.Velocity.Set( 0, 0, 0 );
		this.Transform.Teleport( position );
		this.Engine.Physics.SetPose( this.Entity.Id, this.Transform.ToFlat() );
	}

	/** Version-1 scene fields awaiting migration; new callers use Teleport. */
	public TeleportLegacy( position: FVec3 ): void {
		this.Velocity.Set( 0, 0, 0 );
		this.LegacyTransform.Teleport( position );
		this.Engine.Physics.SetLegacyPose(
			this.Entity.Id,
			this.LegacyTransform.ToFlat(),
		);
	}

	public Face( rotation: FQuat ): void {
		this.Transform.Rotation.CopyFrom( rotation );
	}
}

/** @deprecated Use the C-prefixed component names. */
export {
	CCharacterBody as CharacterBody,
};
