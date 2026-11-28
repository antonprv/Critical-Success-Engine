// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import {
	EPhysBodyType,
	EPhysObjectKind,
	EPhysShape,
} from "../../../Workers/Common/CommonEnums";
import type {
	FPhysicsShapeDescriptor,
} from "../../../Workers/Protocol/PhysicsGameLogicProtocol";
import { CSLogger } from "../../../Logging/Logger";
import { CComponent } from "../../Core/Component";
import { ECollisionLayer } from "../../Core/CollisionLayer";
import type { CSEntity } from "../../Core/Entity";
import { Shapes } from "../../Core/Shapes";
import { Clamp } from "../../Math/MathUtils";
import { FVec3 } from "../../Math/Vec3";
import { CPhysicsBody } from "./PhysicsBodies";

/**
 * Non-solid sensor volume (Godot's Area3D). Override `OnBodyEntered` /
 * `OnBodyExited`. `BuildAsStatic = false` makes it follow the entity's
 * Transform.
 */
export class CTriggerArea extends CPhysicsBody {
	public BuildAsStatic = true;

	protected override readonly ObjectKind = EPhysObjectKind.Trigger;

	protected get BodyType(): EPhysBodyType {
		return this.BuildAsStatic
			? EPhysBodyType.Static
			: EPhysBodyType.Kinematic;
	}

	private readonly _inside = new Set<number>();

	public constructor() {
		super();
		this.Layer = ECollisionLayer.Trigger;
		this.Mask = ECollisionLayer.All;
	}

	/** Entities currently inside. */
	public get BodiesInside(): ReadonlySet<number> {
		return this._inside;
	}

	public override OnPhysicsUpdate(): void {
		if ( this.BuildAsStatic ) {
			return;
		}
		this.Engine.Physics.SetPose( this.Entity.Id, this.Transform.ToFlat() );
	}

	public override OnTriggerEnter( other: CSEntity ): void {
		if ( this._inside.has( other.Id ) ) {
			return;
		}
		this._inside.add( other.Id );
		this.OnBodyEntered( other );
	}

	public override OnTriggerExit( other: CSEntity ): void {
		if ( !this._inside.delete( other.Id ) ) {
			return;
		}
		this.OnBodyExited( other );
	}

	protected OnBodyEntered( _body: CSEntity ): void {
		/* override */
	}

	protected OnBodyExited( _body: CSEntity ): void {
		/* override */
	}
}

/**
 * Trigger for ONE target entity without the physics engine: a point-in-shape
 * test decides enter/exit each step, and a swept segment test catches a target
 * that crossed the whole volume between two steps (enter then exit). Box,
 * Sphere and Capsule; the target is a point, so inflate the shape by its
 * radius.
 */
export class CSimpleTriggerArea extends CComponent {
	public static ToNativeSceneProps(
		props: Readonly<Record<string, unknown>>,
	): Record<string, unknown> {
		return CPhysicsBody.ToNativeSceneProps( props );
	}

	public Shape: FPhysicsShapeDescriptor = Shapes.Box( 2, 2, 2 );

	public TargetName = "Player";

	public IsInside = false;

	private _target: CSEntity | undefined;

	private readonly _lastSampled = new FVec3();

	private _hasSample = false;

	public override Start(): void {
		this._target = this.Engine.World.FindByName( this.TargetName );
	}

	public override OnPhysicsUpdate(): void {
		this._target ??= this.Engine.World.FindByName( this.TargetName );
		if ( !this._target ) {
			return;
		}

		const inverse = this.Transform.Rotation.Inverse();
		const toLocal = ( world: FVec3 ): FVec3 => inverse.Rotate(
			world.Sub( this.Transform.Position ),
		);

		const current = this._target.Transform.Position;
		const currentLocal = toLocal( current );

		// First tick: nothing to sweep from yet, just take the initial sample.
		if ( !this._hasSample ) {
			this._hasSample = true;
			this._lastSampled.CopyFrom( current );
			this.IsInside = this.ContainsInternal( currentLocal );
			return;
		}

		const coarseInside = this.ContainsInternal( currentLocal );

		if ( !this.IsInside && coarseInside ) {
			this.IsInside = true;
			this.OnBodyEnter( this._target );
		} else if ( this.IsInside && !coarseInside ) {
			this.IsInside = false;
			this.OnBodyExit( this._target );
		} else if ( !this.IsInside
			&& !coarseInside
			&& this.IntersectsInternal( toLocal( this._lastSampled ), currentLocal ) ) {
			// Outside before, outside now, yet the path between the two samples
			// went through the volume.
			this.OnBodyEnter( this._target );
			this.OnBodyExit( this._target );
		}

		this._lastSampled.CopyFrom( current );
	}

	protected OnBodyEnter( _target: CSEntity ): void {
		/* override */
	}

	protected OnBodyExit( _target: CSEntity ): void {
		/* override */
	}

	private ContainsInternal( local: FVec3 ): boolean {
		const shape = this.Shape;

		switch ( shape.shape ) {
			case EPhysShape.Box: {
				const half = [
					shape.size[0] * 0.5,
					shape.size[1] * 0.5,
					shape.size[2] * 0.5,
				];

				return FMath.Abs( local.X ) <= half[0]!
					&& FMath.Abs( local.Y ) <= half[1]!
					&& FMath.Abs( local.Z ) <= half[2]!;
			}
			case EPhysShape.Sphere:
				return local.LengthSq() <= shape.radius * shape.radius;
			case EPhysShape.Capsule: {
				const halfSegment = shape.cylinderLength * 0.5;
				const closest = new FVec3(
					0,
					0,
					Clamp( local.Z, -halfSegment, halfSegment ),
				);

				return local.Sub( closest )
					.LengthSq() <= shape.radius * shape.radius;
			}
			default:
				CSLogger.LogError(
					`${ this.Entity.Name }: SimpleTriggerArea doesn't support `
						+ "this shape. Use Box/Sphere/Capsule.",
				);
				return false;
		}
	}

	private IntersectsInternal( from: FVec3, to: FVec3 ): boolean {
		const shape = this.Shape;

		switch ( shape.shape ) {
			case EPhysShape.Box:
				return CSimpleTriggerArea.SegmentIntersectsBoxInternal(
					from,
					to,
					new FVec3(
						shape.size[0] * 0.5,
						shape.size[1] * 0.5,
						shape.size[2] * 0.5,
					),
				);
			case EPhysShape.Sphere:
				return CSimpleTriggerArea.SegmentIntersectsSphereInternal(
					from,
					to,
					shape.radius,
				);
			case EPhysShape.Capsule:
				return CSimpleTriggerArea.SegmentSegmentDistanceSquaredInternal(
					from, to, new FVec3( 0, 0, -shape.cylinderLength * 0.5 ),
					new FVec3( 0, 0, shape.cylinderLength * 0.5 ),
				) <= shape.radius * shape.radius;
			default:
				return false;
		}
	}

	//#region Geometry

	private static SegmentIntersectsBoxInternal(
		from: FVec3,
		to: FVec3,
		halfExtents: FVec3,
	): boolean {
		const direction = to.Sub( from );
		const range = { enter: 0, exit: 1 };

		return CSimpleTriggerArea.ClipAxisInternal(
			from.X,
			direction.X,
			halfExtents.X,
			range,
		)
			&& CSimpleTriggerArea.ClipAxisInternal(
				from.Y,
				direction.Y,
				halfExtents.Y,
				range,
			)
			&& CSimpleTriggerArea.ClipAxisInternal(
				from.Z,
				direction.Z,
				halfExtents.Z,
				range,
			);
	}

	private static ClipAxisInternal(
		origin: number,
		direction: number,
		halfExtent: number,
		range: { enter: number; exit: number; },
	): boolean {
		if ( FMath.Abs( direction ) < 1e-8 ) {
			return origin >= -halfExtent && origin <= halfExtent;
		}

		const inverse = 1 / direction;
		let t1 = ( -halfExtent - origin ) * inverse;
		let t2 = ( halfExtent - origin ) * inverse;

		if ( t1 > t2 ) {
			[t1, t2] = [t2, t1];
		}

		range.enter = FMath.Max( range.enter, t1 );
		range.exit = FMath.Min( range.exit, t2 );
		return range.enter <= range.exit;
	}

	/**
	 * NOTE for the Godot original: SegmentIntersectsSphere there uses `a = |d|`
	 * (instead of d.d) and `c = |from| - r^2` (instead of |from|^2 - r^2), so
	 * the quadratic is wrong whenever the segment is not unit length. Done
	 * properly here.
	 */
	private static SegmentIntersectsSphereInternal(
		from: FVec3,
		to: FVec3,
		radius: number,
	): boolean {
		const direction = to.Sub( from );
		const a = direction.Dot( direction );

		if ( a < 1e-12 ) {
			return from.LengthSq() <= radius * radius;
		}

		const b = 2 * from.Dot( direction );
		const c = from.LengthSq() - radius * radius;
		const discriminant = b * b - 4 * a * c;

		if ( discriminant < 0 ) {
			return false;
		}

		const root = FMath.Sqrt( discriminant );
		const t0 = ( -b - root ) / ( 2 * a );
		const t1 = ( -b + root ) / ( 2 * a );

		// segment [0,1] overlaps the root interval [t0,t1]
		return t1 >= 0 && t0 <= 1;
	}

	/**
	 * Closest distance SQUARED between segment p1-q1 and segment p2-q2
	 * (Ericson, Real-Time Collision Detection 5.1.9). NOTE for the Godot
	 * original: it returns `.FastLength()` (not squared) and then compares
	 * against radius^2.
	 */
	private static SegmentSegmentDistanceSquaredInternal(
		p1: FVec3,
		q1: FVec3,
		p2: FVec3,
		q2: FVec3,
	): number {
		const epsilon = 1e-8;
		const d1 = q1.Sub( p1 );
		const d2 = q2.Sub( p2 );
		const r = p1.Sub( p2 );
		const a = d1.Dot( d1 );
		const e = d2.Dot( d2 );
		const f = d2.Dot( r );

		let s: number,
			t: number;

		if ( a <= epsilon && e <= epsilon ) {
			s = 0;
			t = 0;
		} else if ( a <= epsilon ) {
			s = 0;
			t = Clamp( f / e, 0, 1 );
		} else {
			const c = d1.Dot( r );

			if ( e <= epsilon ) {
				t = 0;
				s = Clamp( -c / a, 0, 1 );
			} else {
				const b = d1.Dot( d2 );
				const denominator = a * e - b * b;

				s = denominator > epsilon
					? Clamp( ( b * f - c * e ) / denominator, 0, 1 )
					: 0;
				t = ( b * s + f ) / e;

				if ( t < 0 ) {
					t = 0;
					s = Clamp( -c / a, 0, 1 );
				} else if ( t > 1 ) {
					t = 1;
					s = Clamp( ( b - c ) / a, 0, 1 );
				}
			}
		}

		return p1.Add( d1.Mul( s ) ).Sub( p2.Add( d2.Mul( t ) ) )
			.LengthSq();
	}

	//#endregion
}

/** @deprecated Use the C-prefixed component names. */
export {
	CTriggerArea as TriggerArea,
	CSimpleTriggerArea as SimpleTriggerArea,
};
