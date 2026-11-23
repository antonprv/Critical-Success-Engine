// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	PhysOpType, type PhysBodyType, type PhysObjectKind,
} from "../../Workers/Common/CommonEnums";
import type {
	PhysicsCommand, PhysicsShapeDescriptor,
} from "../../Workers/Protocol/PhysicsGameLogicProtocol";
import type { FlatTransform } from "../../Workers/Protocol/TransformProtocol";
import { WriteLegacyPose } from "../Math/WorldBasis";
import type { PhysicsRenderBinding } from "./PhysicsRenderBindings";
import { LegacyPhysicsShape } from "./PhysicsShapeBasis";

/** Native Blender pose and shape; capsule/cylinder axis is local Z. */
export interface SpawnBodyArgs {
	entityId: number;
	bodyType: PhysBodyType;
	shape: PhysicsShapeDescriptor;
	transform: FlatTransform;
	layer: number;
	mask: number;
	objectKind?: PhysObjectKind;
	mass?: number;
	continuousDetection?: boolean;
	renderSlot?: number;
}

/** Converts caller-owned Blender data to the legacy worker basis. */
export function LegacyBodyArgs( args: SpawnBodyArgs ): SpawnBodyArgs {
	const transform: FlatTransform = [...args.transform];

	WriteLegacyPose( args.transform, 0, transform, 0 );
	return { ...args, transform, shape: LegacyPhysicsShape( args.shape ) };
}

/** Builds the wire command after the service assigns the render binding. */
export function SpawnBodyCommand(
	args: SpawnBodyArgs,
	kind: PhysObjectKind,
	binding: PhysicsRenderBinding | undefined,
): PhysicsCommand {
	return {
		operation: PhysOpType.SpawnBody,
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
