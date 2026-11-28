// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FQuat } from "../../Engine/Math/Quat";
import { FVec3, type FVec3Tuple } from "../../Engine/Math/Vec3";
import { EPhysBodyType, EPhysOpType } from "../Common/CommonEnums";
import type { FPhysicsCommand } from "../Protocol/PhysicsGameLogicProtocol";
import type { FFlatTransform } from "../Protocol/TransformProtocol";
import { RotateColliderPose } from "./PhysicsBasis";
import type { IPhysicsBridgeExports } from "./PhysicsBridgeContract";
import type { CSPhysicsCharacters } from "./PhysicsCharacters";
import type { CSPhysicsRenderPoseStore } from "./PhysicsRenderPoseStore";
import { CSPhysicsShapeCache } from "./PhysicsShapeCache";

type FTuple3 = [number, number, number];

type FSpawnBodyCommand = Extract<
	FPhysicsCommand,
	{ operation: EPhysOpType.SpawnBody; }
>;

export interface FBodyEntry {
	renderIndex: number;
	entityId: number;
	/**
	 * Bridge body id (dynamic/kinematic) or static id (static) - see
	 * `bodyType`.
	 */
	handle: number;
	bodyType: EPhysBodyType;
	centroidOffset: FTuple3;
	/** How far its shape reaches from its center. */
	reach: number;
}

/** Owns the native bodies and their entity and handle indexes. */
export class CSPhysicsBodies {
	private readonly _entities = new Map<number, FBodyEntry>();

	private readonly _bodyIdToEntity = new Map<number, FBodyEntry>();

	private readonly _shapes: CSPhysicsShapeCache;

	public constructor(
		private readonly _bridge: IPhysicsBridgeExports,
		private readonly _renderPoses: CSPhysicsRenderPoseStore | null,
	) {
		this._shapes = new CSPhysicsShapeCache( _bridge );
	}

	public get Entities(): ReadonlyMap<number, FBodyEntry> {
		return this._entities;
	}

	public get ByHandle(): ReadonlyMap<number, FBodyEntry> {
		return this._bodyIdToEntity;
	}

	public Clear(): void {
		this._entities.clear();
		this._renderPoses?.Clear();
		this._bodyIdToEntity.clear();
		this._shapes.Clear();
	}

	public BindRenderPose(
		entityId: number, renderSlot: number, renderVersion: number,
	): void {
		const body = this._entities.get( entityId );

		if ( body && body.renderIndex >= 0 ) {
			this._renderPoses!.Bind(
				body.renderIndex, renderSlot,
				renderVersion,
			);
		}
	}

	public ApplyMotion(
		operation: EPhysOpType, d: Float64Array, at: number,
	): void {
		switch ( operation ) {
			case EPhysOpType.SetKinematicTarget: {
				const body = this.GetMovable( d[at]! );

				// the physics queues it and moves the body there, a step
				// each, with the velocity that takes it there
				if ( body ) {
					const p = this.CentroidPoseInternal( body, d, at + 1 );

					this._bridge.SetKinematicTarget(
						body.handle, p[0]!, p[1]!, p[2]!, p[3]!, p[4]!, p[5]!,
						p[6]!,
					);
				}
				break;
			}
			case EPhysOpType.SetLinearVelocity:
			case EPhysOpType.SetAngularVelocity:
			case EPhysOpType.ApplyImpulse: {
				const body = this.GetMovable( d[at]! );

				if ( !body ) {
					break;
				}
				// CSPhysics ignores velocity writes while a body sleeps
				this._bridge.SetAwakeState( body.handle, true );
				if ( operation === EPhysOpType.SetLinearVelocity ) {
					this._bridge.SetLinearVelocity(
						body.handle, d[at + 1]!, d[at + 2]!, d[at + 3]!,
					);
				} else if ( operation === EPhysOpType.SetAngularVelocity ) {
					this._bridge.SetAngularVelocity(
						body.handle, d[at + 1]!, d[at + 2]!, d[at + 3]!,
					);
				} else {
					this._bridge.ApplyImpulse(
						body.handle, d[at + 1]!, d[at + 2]!, d[at + 3]!,
						d[at + 4]!, d[at + 5]!, d[at + 6]!,
					);
				}
				break;
			}
			case EPhysOpType.SetAwake: {
				const body = this.GetMovable( d[at]! );

				if ( body ) {
					this._bridge.SetAwakeState( body.handle, d[at + 1] === 1 );
				}
				break;
			}
		}
	}

	/** The pose: [x, y, z, qx, qy, qz, qw] at `at` of `pose`. */
	public Teleport(
		entityId: number,
		pose: ArrayLike<number>,
		at: number,
		characters: CSPhysicsCharacters<FBodyEntry>,
		zUp: boolean,
		legacyGameCoordinates: boolean,
	): void {
		const body = this.GetMovable( entityId );

		if ( !body ) {
			return;
		}
		const p = this.CentroidPoseInternal( body, pose, at );
		const character = characters.Entries.get( entityId );
		const upright = zUp && character !== undefined;

		this.SetPoseAwake(
			body,
			p[0]!,
			p[1]!,
			p[2]!,
			upright ? Math.SQRT1_2 : p[3]!,
			upright ? 0 : p[4]!,
			upright ? 0 : p[5]!,
			upright ? Math.SQRT1_2 : p[6]!,
		);
		if ( body.renderIndex >= 0 ) {
			if ( legacyGameCoordinates ) {
				const renderPose: FFlatTransform = [
					pose[at]!, pose[at + 1]!, pose[at + 2]!, pose[at + 3]!,
					pose[at + 4]!, pose[at + 5]!, pose[at + 6]!,
				];
				RotateColliderPose( renderPose, 0, false );
				this._renderPoses!.WritePose( body.renderIndex, renderPose, 0 );
			} else {
				this._renderPoses!.WritePose( body.renderIndex, pose, at );
			}
		}

		if ( character ) {
			character.position[0] = pose[at]!;
			character.position[1] = pose[at + 1]!;
			character.position[2] = pose[at + 2]!;
		}
	}

	/**
	 * Dynamic or kinematic body for an entity, or undefined (statics have no
	 * body id to poke).
	 */
	public GetMovable( entityId: number ): FBodyEntry | undefined {
		const body = this._entities.get( entityId );

		return body && body.bodyType !== EPhysBodyType.Static ? body : undefined;
	}

	public SpawnBody(
		command: FSpawnBodyCommand,
		characters: CSPhysicsCharacters<FBodyEntry>,
		zUp: boolean,
		legacyGameCoordinates: boolean,
	): void {
		if ( this._entities.has( command.entityId ) ) {
			this.RemoveBody( command.entityId, characters );
		}

		const shape = this._shapes.Resolve( command.shape, command.mass ?? 1 );
		const renderTransform = command.transform;

		if ( legacyGameCoordinates ) {
			const transform: FFlatTransform = [...command.transform];
			RotateColliderPose( transform, 0, true );
			command = { ...command, transform };
		}
		if ( zUp && command.bodyType === EPhysBodyType.Kinematic
			&& shape.capsule ) {
			const [x, y, z] = command.transform;
			command = {
				...command,
				transform: [x, y, z, Math.SQRT1_2, 0, 0, Math.SQRT1_2],
			};
		}
		const handle = this.AddBridgeBodyInternal(
			command,
			shape.id,
			CSPhysicsBodies.CentroidPositionInternal(
				command.transform,
				shape.centroidOffset,
			),
		);

		const entry: FBodyEntry = {
			renderIndex: -1,
			entityId: command.entityId,
			handle,
			bodyType: command.bodyType,
			centroidOffset: shape.centroidOffset,
			reach: shape.reach,
		};

		if ( this._renderPoses && command.bodyType === EPhysBodyType.Dynamic
			&& command.renderSlot !== undefined && command.renderSlot >= 0
			&& command.renderVersion !== undefined
			&& command.renderVersion > 0 ) {
			entry.renderIndex = this._renderPoses.Add(
				command.renderSlot, command.entityId, command.renderVersion,
				renderTransform,
			);
		}
		this._entities.set( command.entityId, entry );
		if ( command.bodyType !== EPhysBodyType.Static ) {
			this._bodyIdToEntity.set( handle, entry );
		}
		if ( command.bodyType === EPhysBodyType.Kinematic && shape.capsule ) {
			characters.RegisterCharacter(
				entry, command.transform, shape.capsule, zUp,
			);
		}
	}

	/**
	 * A hull's pose is that of its centroid: the source origin shifted by the
	 * (rotated) centroid offset.
	 */
	private static CentroidPositionInternal(
		transform: FFlatTransform,
		offset: FVec3Tuple,
	): FVec3Tuple {
		const [px, py, pz, qx, qy, qz, qw] = transform;
		const shift = FQuat.FromTuple( [qx, qy, qz, qw] )
			.Rotate( FVec3.FromTuple( offset ) );

		return [px + shift.X, py + shift.Y, pz + shift.Z];
	}

	private AddBridgeBodyInternal(
		command: FSpawnBodyCommand,
		shapeId: number,
		[x, y, z]: FVec3Tuple,
	): number {
		const [, , , qx, qy, qz, qw] = command.transform;
		// layer/mask are C# `int`: the JS<->.NET marshaller asserts on anything
		// outside int32, so 0xffffffff (4294967295) must be passed as -1 (`|
		// 0`).
		const layer = command.layer | 0;
		const mask = command.mask | 0;

		switch ( command.bodyType ) {
			case EPhysBodyType.Dynamic:
				return this._bridge.AddDynamicBody(
					shapeId, x, y, z, qx, qy, qz, qw, command.mass ?? 1,
					layer, mask, command.entityId, command.objectKind,
					command.continuousDetection ?? false,
				);
			case EPhysBodyType.Kinematic:
				return this._bridge.AddKinematicBody(
					shapeId,
					x,
					y,
					z,
					qx,
					qy,
					qz,
					qw,
					layer,
					mask,
					command.entityId,
					command.objectKind,
				);
			case EPhysBodyType.Static:
				return this._bridge.AddStaticBody(
					shapeId,
					x,
					y,
					z,
					qx,
					qy,
					qz,
					qw,
					layer,
					mask,
					command.entityId,
					command.objectKind,
				);
		}
	}

	public RemoveBody(
		entityId: number, characters: CSPhysicsCharacters<FBodyEntry>,
	): void {
		const body = this._entities.get( entityId );

		if ( !body ) {
			return;
		}

		if ( body.renderIndex >= 0 ) {
			const moved = this._renderPoses!.Remove( body.renderIndex );

			if ( moved >= 0 ) {
				this._entities.get( moved )!.renderIndex = body.renderIndex;
			}
		}
		if ( body.bodyType === EPhysBodyType.Static ) {
			this._bridge.RemoveStatic( body.handle );
		} else {
			this._bridge.RemoveBody( body.handle );
			this._bodyIdToEntity.delete( body.handle );
		}
		this._entities.delete( entityId );
		characters.Remove( entityId );
	}

	/**
	 * An entity's pose ([x, y, z, qx, qy, qz, qw] at `at` of `pose`) as its
	 * body's - the body sits at the shape's centroid - in a scratch array.
	 */
	private CentroidPoseInternal(
		body: FBodyEntry,
		pose: ArrayLike<number>,
		at: number,
	): Float64Array {
		const out = this._centroidPose;
		const [vx, vy, vz] = body.centroidOffset;
		const qx = pose[at + 3]!;
		const qy = pose[at + 4]!;
		const qz = pose[at + 5]!;
		const qw = pose[at + 6]!;
		// the offset turned by the rotation: v + w t + q x t, t = 2 q x v
		const tx = 2 * ( qy * vz - qz * vy );
		const ty = 2 * ( qz * vx - qx * vz );
		const tz = 2 * ( qx * vy - qy * vx );

		out[0] = pose[at]! + vx + qw * tx + ( qy * tz - qz * ty );
		out[1] = pose[at + 1]! + vy + qw * ty + ( qz * tx - qx * tz );
		out[2] = pose[at + 2]! + vz + qw * tz + ( qx * ty - qy * tx );
		out[3] = qx;
		out[4] = qy;
		out[5] = qz;
		out[6] = qw;
		return out;
	}

	private readonly _centroidPose = new Float64Array( 7 );

	/**
	 * CSPhysics recomputes broad-phase bounds only for awake bodies: a pose
	 * written into a sleeping one moves it without finding new overlaps (a
	 * character that stood still and then walked through a coin never touched
	 * it).
	 */
	public SetPoseAwake(
		body: FBodyEntry,
		px: number,
		py: number,
		pz: number,
		qx: number,
		qy: number,
		qz: number,
		qw: number,
	): void {
		this._bridge.SetAwakeState( body.handle, true );
		this._bridge.SetBodyPose( body.handle, px, py, pz, qx, qy, qz, qw );
	}

}

/** @deprecated Use FBodyEntry. */
export type { FBodyEntry as BodyEntry };

/** @deprecated Use CSPhysicsBodies. */
export { CSPhysicsBodies as PhysicsBodies };
