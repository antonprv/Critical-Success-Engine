// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	PhysBodyType,
	PhysObjectKind,
	PhysShape,
} from "../../../Workers/Common/CommonEnums";
import type {
	PhysicsShapeDescriptor,
} from "../../../Workers/Protocol/PhysicsGameLogicProtocol";
import { Component } from "../../Core/Component";
import { CollisionLayer } from "../../Core/CollisionLayer";
import { Shapes } from "../../Core/Shapes";
import { Quat } from "../../Math/Quat";
import { Vec3 } from "../../Math/Vec3";
import {
	BlenderToLegacyExtents,
	BlenderToLegacyPoints,
} from "../../Math/WorldBasis";
import type { BodyState } from "../../Services/PhysicsService";

/**
 * Common plumbing of every body component (Godot Body3D wrapper in the Godot
 * project): collision layer/mask fields and registering/removing the body with
 * the physics world under this entity's id.
 */
export abstract class PhysicsBody extends Component {
	public static ToLegacySceneProps(
		props: Readonly<Record<string, unknown>>,
	): Record<string, unknown> {
		const shape = props["Shape"] as PhysicsShapeDescriptor | undefined;

		switch ( shape?.shape ) {
			case PhysShape.Box: return {
				...props,
				Shape: { ...shape, size: BlenderToLegacyExtents( shape.size ) },
			};
			case PhysShape.ConvexHull: return {
				...props,
				Shape: {
					...shape,
					points: BlenderToLegacyPoints( shape.points ),
				},
			};
			case PhysShape.TriangleMesh:
				return { ...props, Shape: {
					...shape,
					vertices: BlenderToLegacyPoints( shape.vertices ),
					scale: BlenderToLegacyExtents( shape.scale ),
				} };
			default: return { ...props };
		}
	}

	public Shape: PhysicsShapeDescriptor = Shapes.Box( 1, 1, 1 );

	public Layer: number = CollisionLayer.World;

	public Mask: number = CollisionLayer.All;

	protected abstract readonly BodyType: PhysBodyType;

	protected readonly ObjectKind: PhysObjectKind = PhysObjectKind.Solid;

	protected GetSpawnExtras(): {
		mass?: number;
		continuousDetection?: boolean;
	} {
		return {};
	}

	public override Awake(): void {
		this.CreateBody();
	}

	public override OnEnable(): void {
		this.CreateBody();
	}

	public override OnDisable(): void {
		this.Engine.Physics.RemoveBody( this.Entity.Id );
	}

	protected CreateBody(): void {
		this.Engine.Physics.SpawnLegacyBody( {
			entityId: this.Entity.Id,
			bodyType: this.BodyType,
			shape: this.Shape,
			transform: this.LegacyTransform.ToFlat(),
			layer: this.Layer,
			mask: this.Mask,
			objectKind: this.ObjectKind,
			...( this.BodyType === PhysBodyType.Dynamic
				? { renderSlot: this.LegacyTransform.Slot } : {} ),
			...this.GetSpawnExtras(),
		} );
	}

	public override OnDestroy(): void {
		this.Engine.Physics.RemoveBody( this.Entity.Id );
	}

	protected get BodyState(): BodyState | undefined {
		return this.Engine.Physics.GetBodyState( this.Entity.Id );
	}
}

/**
 * Immobile level geometry (Godot StaticBody3D wrapper). Any shape, including
 * Shapes.TriangleMesh. Baked into the broadphase - never moves.
 */
export class StaticBody extends PhysicsBody {
	protected readonly BodyType = PhysBodyType.Static;
}

/**
 * Regular dynamic object (Godot RigidBody3D wrapper): the simulation owns its
 * pose, this component copies it onto the Transform.
 */
export class RigidBody extends PhysicsBody {
	public Mass = 1;

	/** Sweep-based collision for fast, small bodies. */
	public ContinuousDetection = false;

	protected readonly BodyType = PhysBodyType.Dynamic;

	protected override GetSpawnExtras(): {
		mass: number;
		continuousDetection: boolean;
	} {
		return {
			mass: this.Mass,
			continuousDetection: this.ContinuousDetection,
		};
	}

	protected override CreateBody(): void {
		super.CreateBody();
		this.LegacyTransform.IsPhysicsDriven = true;
		this.LegacyTransform.PreviousPosition.CopyFrom(
			this.LegacyTransform.Position,
		);
		this.LegacyTransform.PreviousRotation.CopyFrom(
			this.LegacyTransform.Rotation,
		);
	}

	public override OnPhysicsSync(): void {
		const state = this.BodyState;

		if ( state ) {
			this.Transform.PushPhysicsPose(
				state.Position,
				state.Rotation,
				this.Engine.Time.PhysicsStepCount,
			);
		}
	}

	/** Latest simulated linear velocity (as of the last physics step). */
	public get LinearVelocity(): Vec3 {
		return this.BodyState?.LinearVelocity ?? new Vec3();
	}

	public get AngularVelocity(): Vec3 {
		return this.BodyState?.AngularVelocity ?? new Vec3();
	}

	public SetLinearVelocity( velocity: Vec3 ): void {
		this.Engine.Physics.SetLinearVelocity( this.Entity.Id, velocity );
	}

	public SetAngularVelocity( velocity: Vec3 ): void {
		this.Engine.Physics.SetAngularVelocity( this.Entity.Id, velocity );
	}

	/**
	 * `worldPoint` is where the impulse is applied (world space); the body
	 * centre is its transform position.
	 */
	public ApplyImpulse( impulse: Vec3, worldPoint?: Vec3 ): void {
		const offset = worldPoint
			? worldPoint.Sub( this.Transform.Position )
			: new Vec3();
		this.Engine.Physics.ApplyImpulse( this.Entity.Id, impulse, offset );
	}

	/** Version-1 compatibility for scripts not yet migrated to Blender axes. */
	public SetLegacyLinearVelocity( velocity: Vec3 ): void {
		this.Engine.Physics.SetLegacyLinearVelocity( this.Entity.Id, velocity );
	}

	public SetLegacyAngularVelocity( velocity: Vec3 ): void {
		this.Engine.Physics.SetLegacyAngularVelocity(
			this.Entity.Id,
			velocity,
		);
	}

	public ApplyLegacyImpulse( impulse: Vec3, worldPoint?: Vec3 ): void {
		const offset = worldPoint
			? worldPoint.Sub( this.LegacyTransform.Position ) : new Vec3();

		this.Engine.Physics.ApplyLegacyImpulse(
			this.Entity.Id,
			impulse,
			offset,
		);
	}

	public get LegacyLinearVelocity(): Vec3 {
		return this.Engine.Physics.GetLegacyBodyState(
			this.Entity.Id,
		)?.LinearVelocity ?? new Vec3();
	}

	public get LegacyAngularVelocity(): Vec3 {
		return this.Engine.Physics.GetLegacyBodyState(
			this.Entity.Id,
		)?.AngularVelocity ?? new Vec3();
	}

	public Teleport(
		position: Vec3,
		rotation: Quat = this.Transform.Rotation,
	): void {
		this.Transform.Teleport( position, rotation );
		this.Engine.Physics.SetPose( this.Entity.Id, this.Transform.ToFlat() );
	}

	/** Version-1 compatibility; new callers use Teleport in Blender axes. */
	public TeleportLegacy(
		position: Vec3,
		rotation: Quat = this.LegacyTransform.Rotation,
	): void {
		this.LegacyTransform.Teleport( position, rotation );
		this.Engine.Physics.SetLegacyPose(
			this.Entity.Id,
			this.LegacyTransform.ToFlat(),
		);
	}
}

/**
 * Kinematic body driven by whatever moves this entity's Transform - an Update
 * script, a tween, anything (Godot AnimatableBody3D wrapper). It never reacts
 * to forces, but everything else collides with it and gets carried along: each
 * physics step the pose is pushed to the simulation, which derives velocity
 * from the movement since last time.
 */
export class KinematicBody extends PhysicsBody {
	protected readonly BodyType = PhysBodyType.Kinematic;

	public override OnPhysicsSync(): void {
		const state = this.BodyState;

		if ( state ) {
			this.Transform.PushSimulatedPose(
				state.Position, state.Rotation,
				this.Engine.Time.PhysicsStepCount,
			);
		}
	}

	/**
	 * Once a physics step: where the scripts have put it is where the body
	 * should go next. Delivery and the target queue can delay that move;
	 * OnPhysicsSync records when the simulation actually reached each pose.
	 */
	public override OnPhysicsUpdate(): void {
		this.Engine.Physics.SetKinematicTarget(
			this.Entity.Id,
			this.Transform.ToFlat(),
		);
	}
}
