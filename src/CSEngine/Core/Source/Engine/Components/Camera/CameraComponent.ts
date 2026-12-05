// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import type {
	FCameraPose,
} from "../../../Workers/Protocol/RenderGameLogicProtocol";
import { CComponent } from "../../Core/Component";
import { ECollisionLayer } from "../../Core/CollisionLayer";
import type { CSEntity } from "../../Core/Entity";
import { Clamp, DegToRad } from "../../Math/MathUtils";
import { FQuat } from "../../Math/Quat";
import { FVec3, type FVec3Tuple } from "../../Math/Vec3";
import { LegacyToBlenderVector } from "../../Math/WorldBasis";
import type { CSInputService } from "../../Services/InputService";
import { FPhysicsSweepHit } from "../../Services/PhysicsService";
import type { ICameraSource } from "../../Services/RenderService";

/**
 * Mouse-look camera following a target: first person, or third person on a
 * spring arm that a sphere sweep pulls in front of walls. Yaw/pitch in degrees;
 * the mover steers by `GetForwardDirection` / `GetRightDirection`. Public
 * poses/directions use Blender axes: +Y forward, +Z up.
 */
export class CCameraComponent extends CComponent implements ICameraSource {
	public TargetName = "Player";

	public MouseSensitivity = 0.1;

	public FovDegrees = 70;

	public EyeHeight = 1.6;

	public MinPitch = -85;

	public MaxPitch = 85;

	public ThirdPerson = false;

	/**
	 * Off: the mouse doesn't turn the view (a top-down or fixed camera keeps
	 * its Yaw and Pitch).
	 */
	public LookEnabled = true;

	/** The input action that switches first / third person. */
	public ToggleAction = "ToggleView";

	/** The actions a stick uses to look left, right, up and down. */
	public LookLeftAction = "LookLeft";

	public LookRightAction = "LookRight";

	public LookUpAction = "LookUp";

	public LookDownAction = "LookDown";

	/**
	 * How fast a gamepad's right stick turns the view, degrees per second at
	 * full tilt.
	 */
	public PadLookSpeed = 150;

	public ArmLength = 4;

	public ArmRadius = 0.2;

	public ArmMargin = 0.05;

	public Yaw = 0;

	public Pitch = 0;

	private _target: CSEntity | undefined;

	private _armLength = 0;

	/** The arm's sweep: asked again once answered. */
	private readonly _sweep = new FPhysicsSweepHit();

	/** The sweep was asked: its answer is the arm's length once in. */
	private _swept = false;

	private readonly _scratch = new Float64Array( 7 );

	public override Awake(): void {
		this.Engine.Render.MainCamera = this;
		this._armLength = this.ArmLength;
	}

	public override Start(): void {
		this.FindTargetInternal();
	}

	private FindTargetInternal(): void {
		this._target = this.Engine.World.FindByName( this.TargetName );
	}

	public override OnInputUpdate( input: CSInputService, dt: number ): void {
		// consumed either way: nothing saved up for when look comes back
		const [dx, dy] = input.ConsumeLookDelta();

		if ( this.LookEnabled ) {
			// The mouse in pixels, a gamepad stick (the Look actions) in
			// degrees per second. The player's settings: sensitivity
			// multipliers and inverted up/down.
			const settings = this.Engine.Settings;
			const mouse = this.MouseSensitivity * settings.Number(
				"MouseSensitivity",
			);
			const pad = this.PadLookSpeed
				* settings.Number( "PadLookSpeed" )
				* dt;
			const vertical = settings.Toggle( "InvertLook" ) ? -1 : 1;
			const stickX = ( input.ActionValue( this.LookLeftAction )
				- input.ActionValue( this.LookRightAction ) ) * pad;
			const stickY = ( input.ActionValue( this.LookUpAction )
				- input.ActionValue( this.LookDownAction ) ) * pad;
			this.Yaw += -dx * mouse + stickX;
			this.Pitch = Clamp(
				this.Pitch + vertical * ( -dy * mouse + stickY ),
				this.MinPitch,
				this.MaxPitch,
			);
		}

		if ( input.ActionJustPressed( this.ToggleAction ) ) {
			this.ThirdPerson = !this.ThirdPerson;
		}
	}

	public override Update( _dt: number ): void {
		if ( !this.ThirdPerson ) {
			this._armLength = 0;
			return;
		}

		if ( !this._target ) {
			this.FindTargetInternal();
		}
		if ( !this._target ) {
			return;
		}

		// One sweep in flight at a time; the camera uses the latest answer (a
		// tick or two old - invisible in practice).
		const sweep = this._sweep;

		if ( sweep.Pending ) {
			return;
		}
		this.TakeSweepInternal();
		this._swept = true;

		const pivot = this.WritePivotInternal(
			this.Engine.Time.RenderStep,
			this._pivot,
		);
		const back = this._rotation
			.SetYawPitch( this.Yaw * DegToRad, this.Pitch * DegToRad )
			.RotateInto( 0, -1, 0, this._back );

		this.Engine.Physics.SweepSphereInto(
			sweep,
			pivot,
			back,
			this.ArmLength,
			this.ArmRadius,
			ECollisionLayer.Character,
			ECollisionLayer.World,
			this._target.Id,
		);
	}

	/** The sweep's answer, once in: the arm's length (the margin off). */
	private TakeSweepInternal(): void {
		const sweep = this._sweep;

		if ( !this._swept || sweep.Pending ) {
			return;
		}
		this._swept = false;
		this._armLength = sweep.Hit
			? FMath.Max( 0, sweep.Distance - this.ArmMargin )
			: this.ArmLength;
	}

	private readonly _pivot = new FVec3();

	private readonly _back = new FVec3();

	private RotationInternal(): FQuat {
		return FQuat.FromYawPitch( this.Yaw * DegToRad, this.Pitch * DegToRad );
	}

	/** The point the camera turns around (the target's eyes), into `out`. */
	private WritePivotInternal( at: number, out: FVec3 ): FVec3 {
		if ( !this._target ) {
			return out.CopyFrom( this.Transform.Position );
		}
		this._target.Transform.WriteInterpolated( at, this._scratch, 0 );
		return out.Set(
			this._scratch[0]!,
			this._scratch[1]!,
			this._scratch[2]! + this.EyeHeight,
		);
	}

	/**
	 * Asked every frame: written into what this camera keeps (the render
	 * service copies it into its message) - nothing made.
	 */
	public GetPose( at: number ): FCameraPose {
		const rotation = this._rotation.SetYawPitch(
			this.Yaw * DegToRad,
			this.Pitch * DegToRad,
		);
		const position = this.WritePivotInternal( at, this.Transform.Position );

		if ( this.ThirdPerson ) {
			this.TakeSweepInternal();
			position.AddInPlace(
				rotation.RotateInto( 0, -this._armLength, 0, this._arm ),
			);
		}
		this.Transform.Rotation.CopyFrom( rotation );
		const pose = this._pose;
		const transform = pose.transform;

		transform[0] = position.X;
		transform[1] = position.Y;
		transform[2] = position.Z;
		transform[3] = rotation.X;
		transform[4] = rotation.Y;
		transform[5] = rotation.Z;
		transform[6] = rotation.W;
		pose.fov = this.FovDegrees * DegToRad;
		return pose;
	}

	private readonly _pose: FCameraPose = {
		basis: "blender",
		transform: [ 0, 0, 0, 0, 0, 0, 1 ],
		fov: 0,
	};

	private readonly _rotation = new FQuat();

	private readonly _arm = new FVec3();

	/** Where the camera looks (world space, unit length, includes pitch). */
	public GetForwardDirection(): FVec3 {
		return this.RotationInternal().Rotate( FVec3.Forward() );
	}

	public GetRightDirection(): FVec3 {
		return this.RotationInternal().Rotate( new FVec3( 1, 0, 0 ) );
	}
}

/**
 * A camera that never moves: put it at `Transform.Position`, looking at
 * `LookAt`.
 */
export class CFixedCamera extends CComponent implements ICameraSource {
	public static ToNativeSceneProps(
		props: Readonly<Record<string, unknown>>,
	): Record<string, unknown> {
		const target = props["LookAt"] as FVec3Tuple | undefined;

		return target
			? { ...props, LookAt: LegacyToBlenderVector( target ) }
			: { ...props };
	}

	/** Native Blender world target (+X right, +Y forward, +Z up). */
	public LookAt: [number, number, number] = [0, 0, 0];

	public FovDegrees = 60;

	public override Awake(): void {
		this.Engine.Render.MainCamera = this;
	}

	public GetPose( _at: number ): FCameraPose {
		const p = this.Transform.Position;
		const look = this.LookAt;
		const last = this._pose;

		// asked every frame, and a fixed camera rarely moves: the last pose
		// while nothing it is made of changed
		if ( last && this._from[0] === p.X && this._from[1] === p.Y
			&& this._from[2] === p.Z && this._from[3] === look[0]
			&& this._from[4] === look[1] && this._from[5] === look[2]
			&& last.fov === this.FovDegrees * DegToRad ) {
			return last;
		}
		const rotation = FQuat.LookAt( p, FVec3.FromTuple( look ) );
		this._from = [p.X, p.Y, p.Z, look[0], look[1], look[2]];
		this._pose = {
			basis: "blender",
			transform: [
				p.X,
				p.Y,
				p.Z,
				rotation.X,
				rotation.Y,
				rotation.Z,
				rotation.W,
			],
			fov: this.FovDegrees * DegToRad,
		};
		return this._pose;
	}

	/** The last pose, and the position and target it was made from. */
	private _pose: FCameraPose | null = null;

	private _from: number[] = [];
}

/** @deprecated Use the C-prefixed component names. */
export {
	CCameraComponent as CameraComponent,
	CFixedCamera as FixedCamera,
};
