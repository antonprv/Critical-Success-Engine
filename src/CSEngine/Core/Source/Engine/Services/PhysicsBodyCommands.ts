// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	EPhysOpType, type EPhysBodyType, type EPhysObjectKind,
} from "../../Workers/Common/CommonEnums";
import type {
	FPhysicsCommand, FPhysicsShapeDescriptor,
} from "../../Workers/Protocol/PhysicsGameLogicProtocol";
import type { FFlatTransform } from "../../Workers/Protocol/TransformProtocol";
import type { CSPhysicsCommandWriter } from "../../Workers/Protocol/PhysicsCommandBuffer";
import type { FVec3 } from "../Math/Vec3";
import { WriteLegacyPose } from "../Math/WorldBasis";
import type { FPhysicsRenderBinding } from "./PhysicsRenderBindings";
import { LegacyPhysicsShape } from "./PhysicsShapeBasis";

/** Native Blender pose and shape; capsule/cylinder axis is local Z. */
export interface FSpawnBodyArgs {
	entityId: number;
	bodyType: EPhysBodyType;
	shape: FPhysicsShapeDescriptor;
	transform: FFlatTransform;
	layer: number;
	mask: number;
	objectKind?: EPhysObjectKind;
	mass?: number;
	continuousDetection?: boolean;
	renderSlot?: number;
}

/** Converts caller-owned Blender data to the legacy worker basis. */
export function LegacyBodyArgs( args: FSpawnBodyArgs ): FSpawnBodyArgs {
	const transform: FFlatTransform = [...args.transform];

	WriteLegacyPose( args.transform, 0, transform, 0 );
	return { ...args, transform, shape: LegacyPhysicsShape( args.shape ) };
}

/** Builds the wire command after the service assigns the render binding. */
export function SpawnBodyCommand(
	args: FSpawnBodyArgs,
	kind: EPhysObjectKind,
	binding: FPhysicsRenderBinding | undefined,
): FPhysicsCommand {
	return {
		operation: EPhysOpType.SpawnBody,
		entityId: args.entityId,
		bodyType: args.bodyType,
		shape: args.shape,
		transform: args.transform,
		layer: args.layer,
		mask: args.mask,
		objectKind: kind,
		...( binding ? {
			renderSlot: binding.Slot, renderVersion: binding.Version,
		} : {} ),
		...( args.mass !== undefined ? { mass: args.mass } : {} ),
		...( args.continuousDetection !== undefined
			? { continuousDetection: args.continuousDetection }
			: {} ),
	};
}

/** Write linear or angular velocity in the worker's legacy basis. */
export function WriteBodyVelocity(
	writer: CSPhysicsCommandWriter,
	operation: EPhysOpType.SetLinearVelocity | EPhysOpType.SetAngularVelocity,
	entityId: number, velocity: FVec3, legacy: boolean,
): void {
	writer.Velocity(
		operation, entityId, velocity.X, legacy ? velocity.Y : velocity.Z,
		legacy ? velocity.Z : velocity.Y === 0 ? 0 : -velocity.Y,
	);
}

export function WriteBodyImpulse(
	writer: CSPhysicsCommandWriter, entityId: number, impulse: FVec3,
	legacy: boolean, offset?: FVec3,
): void {
	const y = offset?.Y ?? 0;
	const z = offset?.Z ?? 0;

	writer.ApplyImpulse(
		entityId, impulse.X, legacy ? impulse.Y : impulse.Z,
		legacy ? impulse.Z : impulse.Y === 0 ? 0 : -impulse.Y,
		offset?.X ?? 0, legacy ? y : z, legacy ? z : y === 0 ? 0 : -y,
	);
}

/** Encodes body poses with a reusable conversion buffer for Blender input. */
export class CSPhysicsBodyPoseCommands {
	private readonly _scratch: FFlatTransform = [0, 0, 0, 0, 0, 0, 1];

	public constructor( private readonly _writer: CSPhysicsCommandWriter ) {
	}

	public Write(
		operation: EPhysOpType.SetPose | EPhysOpType.SetKinematicTarget,
		entityId: number, transform: FFlatTransform, legacy: boolean,
	): void {
		if ( !legacy ) {
			WriteLegacyPose( transform, 0, this._scratch, 0 );
			transform = this._scratch;
		}
		this._writer.Pose( operation, entityId, transform );
	}
}

/** @deprecated Use FSpawnBodyArgs. */
export type { FSpawnBodyArgs as SpawnBodyArgs };

/** @deprecated Use CSPhysicsBodyPoseCommands. */
export { CSPhysicsBodyPoseCommands as PhysicsBodyPoseCommands };
