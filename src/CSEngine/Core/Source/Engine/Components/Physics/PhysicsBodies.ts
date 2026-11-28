// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	EPhysBodyType,
	EPhysObjectKind,
	EPhysShape,
	ERendMesh,
} from "../../../Workers/Common/CommonEnums";
import type {
	FPhysicsShapeDescriptor,
} from "../../../Workers/Protocol/PhysicsGameLogicProtocol";
import { CComponent } from "../../Core/Component";
import type { FComponentManifest } from "../../Core/EntityManifest";
import { ECollisionLayer } from "../../Core/CollisionLayer";
import { RoundShapeScale, Shapes } from "../../Core/Shapes";
import { FQuat } from "../../Math/Quat";
import { FVec3 } from "../../Math/Vec3";
import { NativePhysicsShape } from "../../Services/PhysicsShapeBasis";
import type { FBodyState } from "../../Services/PhysicsService";
import type { CSRenderService } from "../../Services/RenderService";
import { LegacyToBlenderPoints } from "../../Math/WorldBasis";
import { IsMapModelPath } from "../../Projects/MapModelPath";
import type {
	FMeshDescriptor,
} from "../../../Workers/Protocol/RenderGameLogicProtocol";
import { ResolveMapMesh, type EMapMeshPreset } from "../MapMeshSelection";
import { CMeshRenderer } from "../MeshRenderer";

/**
 * Common plumbing of every body component (Godot Body3D wrapper in the Godot
 * project): collision layer/mask fields and registering/removing the body with
 * the physics world under this entity's id.
 */
export abstract class CPhysicsBody extends CComponent {
	public static ToNativeSceneProps(
		props: Readonly<Record<string, unknown>>,
	): Record<string, unknown> {
		const shape = props["Shape"] as FPhysicsShapeDescriptor | undefined;

		return shape
			? { ...props, Shape: NativePhysicsShape( shape ) }
			: { ...props };
	}

	public Shape: FPhysicsShapeDescriptor = Shapes.Box( 1, 1, 1 );

	public Layer: number = ECollisionLayer.World;

	public Mask: number = ECollisionLayer.All;

	protected abstract readonly BodyType: EPhysBodyType;

	protected readonly ObjectKind: EPhysObjectKind = EPhysObjectKind.Solid;

	/** Returns the spawn options supplied by the body subtype. */
	protected GetSpawnExtrasProtected(): {
		mass?: number;
		continuousDetection?: boolean;
	} {
		return this.GetSpawnExtras();
	}

	/** Existing override point for body subclasses. */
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
		const shape = this.ResolveCollisionShapeProtected();
		const [x, y, z] = this.Entity.Scale;
		let scaled = shape;

		switch ( shape.shape ) {
			case EPhysShape.Sphere:
				scaled = Shapes.Sphere(
					shape.radius * RoundShapeScale( this.Entity.Scale ).Sphere,
				);
				break;
			case EPhysShape.Cylinder:
				scaled = Shapes.Cylinder(
					shape.radius * RoundShapeScale( this.Entity.Scale ).Radius,
					shape.height * z,
				);
				break;
			case EPhysShape.Capsule:
				if ( x !== 1 || y !== 1 || z !== 1 ) {
					scaled = Shapes.Capsule(
						shape.radius * RoundShapeScale( this.Entity.Scale ).Radius,
						( shape.cylinderLength + 2 * shape.radius ) * z,
					);
				}
				break;
			case EPhysShape.Box:
				scaled = Shapes.Box( shape.size[0] * x, shape.size[1] * y, shape.size[2] * z );
				break;
			case EPhysShape.ConvexHull:
				if ( x !== 1 || y !== 1 || z !== 1 ) {
					const scale = this.Entity.Scale;

					scaled = Shapes.ConvexHull( shape.points.map(
						( value, index ) => value * scale[index % 3]!,
					) );
				}
				break;
			case EPhysShape.TriangleMesh:
				scaled = { ...shape, scale: [
					shape.scale[0] * x, shape.scale[1] * y, shape.scale[2] * z,
				] };
				break;
		}

		this.Engine.Physics.SpawnBody( {
			entityId: this.Entity.Id,
			bodyType: this.BodyType,
			shape: scaled,
			transform: this.Transform.ToFlat(),
			layer: this.Layer,
			mask: this.Mask,
			objectKind: this.ObjectKind,
			...( this.BodyType === EPhysBodyType.Dynamic
				? { renderSlot: this.Transform.Slot } : {} ),
			...this.GetSpawnExtrasProtected(),
		} );
	}

	protected ResolveCollisionShapeProtected(): FPhysicsShapeDescriptor {
		return this.Shape;
	}

	public override OnDestroy(): void {
		this.Engine.Physics.RemoveBody( this.Entity.Id );
	}

	protected get BodyState(): FBodyState | undefined {
		return this.Engine.Physics.GetBodyState( this.Entity.Id );
	}
}

const PreparedCollisionShape = Symbol( "PreparedCollisionShape" );

/** Collision settings common to authored static and kinematic bodies. */
abstract class CAuthoredPhysicsBody extends CPhysicsBody {
	public static PrepareMapProps(
		props: Readonly<Record<string, unknown>>,
		components: readonly FComponentManifest[],
		render: CSRenderService,
	): Promise<Record<string, unknown>> | undefined {
		const convex = props["CollisionMode"] === "Convex";
		let mesh: FMeshDescriptor | null | undefined;

		if ( convex ) {
			const renderers = components.filter( ( component ) => (
				component.type === CMeshRenderer
				|| component.type.prototype instanceof CMeshRenderer
			) );
			const index = props["CollisionRenderer"] ?? renderers.length - 1;
			const renderer = typeof index === "number" ? renderers[index] : undefined;
			const fields = renderer?.props;

			mesh = fields?.["Preset"] || fields?.["Model"]
				? ResolveMapMesh( fields["Preset"], fields["Model"] )
				: fields?.["Mesh"] as FMeshDescriptor | undefined;
		} else if ( IsMapModelPath( props["CollisionShape"] ) ) {
			mesh = ResolveMapMesh( "", props["CollisionShape"] );
		}
		if ( mesh?.shape !== ERendMesh.Gltf ) {
			return undefined;
		}

		return render.LoadModelCollisionPoints( mesh ).then( ( source ) => {
			const points = LegacyToBlenderPoints( source );

			if ( points.length < ( convex ? 12 : 3 ) ) {
				throw new Error( "Collision model has too few vertices." );
			}
			const shape = convex ? Shapes.ConvexHull( points ) : ModelBounds( points );

			return { ...props, [PreparedCollisionShape]: shape };
		} );
	}

	public CollisionMode: "Simple" | "Convex" = "Simple";

	public CollisionShape: EMapMeshPreset | `Content/${ string }` | "" = "";

	private [PreparedCollisionShape]: FPhysicsShapeDescriptor | undefined;

	/** Zero-based renderer index. Null selects the last attached renderer. */
	public CollisionRenderer: number | null = null;

	protected override ResolveCollisionShapeProtected(): FPhysicsShapeDescriptor {
		if ( this[PreparedCollisionShape] ) {
			return this[PreparedCollisionShape];
		}
		if ( this.CollisionMode === "Convex" ) {
			const renderers = this.Entity.GetComponents( CMeshRenderer );
			const renderer = renderers[
				this.CollisionRenderer ?? renderers.length - 1
			];
			const mesh = renderer?.ResolveMesh();

			if ( !mesh ) {
				throw new Error( "Convex collision requires a mesh renderer." );
			}
			return CollisionForMesh( mesh );
		}
		if ( !this.CollisionShape ) {
			return super.ResolveCollisionShapeProtected();
		}
		const mesh = ResolveMapMesh( this.CollisionShape, "" );

		if ( !mesh ) {
			throw new Error( "Unknown simple collision preset." );
		}
		return CollisionForMesh( mesh );
	}
}

function ModelBounds( points: readonly number[] ): FPhysicsShapeDescriptor {
	const extents: [number, number, number] = [0.001, 0.001, 0.001];

	for ( const [index, point] of points.entries() ) {
		const axis = index % 3 as 0 | 1 | 2;
		extents[axis] = Math.max( extents[axis], 2 * Math.abs( point ) );
	}
	return Shapes.Box( ...extents );
}

function CollisionForMesh( mesh: FMeshDescriptor ): FPhysicsShapeDescriptor {
	switch ( mesh.shape ) {
		case ERendMesh.Box:
			return Shapes.Box( ...mesh.size );
		case ERendMesh.Sphere:
			return Shapes.Sphere( mesh.diameter / 2 );
		case ERendMesh.Capsule:
			return Shapes.Capsule( mesh.radius, mesh.height );
		case ERendMesh.Cylinder:
			return Shapes.Cylinder( mesh.diameter / 2, mesh.height );
		case ERendMesh.Triangles:
			return Shapes.ConvexHull( mesh.vertices );
		default:
			throw new Error( "The selected mesh has no inline collision geometry." );
	}
}

/**
 * Immobile level geometry (Godot StaticBody3D wrapper). Any shape, including
 * Shapes.TriangleMesh. Baked into the broadphase - never moves.
 */
export class CStaticBody extends CAuthoredPhysicsBody {
	protected readonly BodyType = EPhysBodyType.Static;
}

/**
 * Regular dynamic object (Godot RigidBody3D wrapper): the simulation owns its
 * pose, this component copies it onto the Transform.
 */
export class CRigidBody extends CPhysicsBody {
	public Mass = 1;

	/** Sweep-based collision for fast, small bodies. */
	public ContinuousDetection = false;

	protected readonly BodyType = EPhysBodyType.Dynamic;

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
		this.Transform.IsPhysicsDriven = true;
		this.Transform.PreviousPosition.CopyFrom(
			this.Transform.Position,
		);
		this.Transform.PreviousRotation.CopyFrom(
			this.Transform.Rotation,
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
	public get LinearVelocity(): FVec3 {
		return this.BodyState?.LinearVelocity ?? new FVec3();
	}

	public get AngularVelocity(): FVec3 {
		return this.BodyState?.AngularVelocity ?? new FVec3();
	}

	public SetLinearVelocity( velocity: FVec3 ): void {
		this.Engine.Physics.SetLinearVelocity( this.Entity.Id, velocity );
	}

	public SetAngularVelocity( velocity: FVec3 ): void {
		this.Engine.Physics.SetAngularVelocity( this.Entity.Id, velocity );
	}

	/**
	 * `worldPoint` is where the impulse is applied (world space); the body
	 * centre is its transform position.
	 */
	public ApplyImpulse( impulse: FVec3, worldPoint?: FVec3 ): void {
		const offset = worldPoint
			? worldPoint.Sub( this.Transform.Position )
			: new FVec3();
		this.Engine.Physics.ApplyImpulse( this.Entity.Id, impulse, offset );
	}

	/** Version-1 compatibility for scripts not yet migrated to Blender axes. */
	public SetLegacyLinearVelocity( velocity: FVec3 ): void {
		this.Engine.Physics.SetLegacyLinearVelocity( this.Entity.Id, velocity );
	}

	public SetLegacyAngularVelocity( velocity: FVec3 ): void {
		this.Engine.Physics.SetLegacyAngularVelocity(
			this.Entity.Id,
			velocity,
		);
	}

	public ApplyLegacyImpulse( impulse: FVec3, worldPoint?: FVec3 ): void {
		const offset = worldPoint
			? worldPoint.Sub( this.LegacyTransform.Position ) : new FVec3();

		this.Engine.Physics.ApplyLegacyImpulse(
			this.Entity.Id,
			impulse,
			offset,
		);
	}

	public get LegacyLinearVelocity(): FVec3 {
		return this.Engine.Physics.GetLegacyBodyState(
			this.Entity.Id,
		)?.LinearVelocity ?? new FVec3();
	}

	public get LegacyAngularVelocity(): FVec3 {
		return this.Engine.Physics.GetLegacyBodyState(
			this.Entity.Id,
		)?.AngularVelocity ?? new FVec3();
	}

	public Teleport(
		position: FVec3,
		rotation: FQuat = this.Transform.Rotation,
	): void {
		this.Transform.Teleport( position, rotation );
		this.Engine.Physics.SetPose( this.Entity.Id, this.Transform.ToFlat() );
	}

	/** Version-1 compatibility; new callers use Teleport in Blender axes. */
	public TeleportLegacy(
		position: FVec3,
		rotation: FQuat = this.LegacyTransform.Rotation,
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
export class CKinematicBody extends CAuthoredPhysicsBody {
	protected readonly BodyType = EPhysBodyType.Kinematic;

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

/** @deprecated Use the C-prefixed component names. */
export {
	CPhysicsBody as PhysicsBody,
	CStaticBody as StaticBody,
	CRigidBody as RigidBody,
	CKinematicBody as KinematicBody,
};
