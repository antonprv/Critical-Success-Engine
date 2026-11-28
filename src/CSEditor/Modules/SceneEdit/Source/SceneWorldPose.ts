// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FQuat } from "../../../../CSEngine/Core/Source/Engine/Math/Quat";
import { FVec3 } from "../../../../CSEngine/Core/Source/Engine/Math/Vec3";
import { IdentityRotation } from "./Orientation";
import type { FTextEntity } from "./SceneText";

export function SceneWorldPose(entities: readonly FTextEntity[], entity?: FTextEntity): { Position: FVec3; Rotation: FQuat; } {
	const position = FVec3.FromTuple(entity?.Position ?? [0, 0, 0]);
	const rotation = FQuat.FromTuple(entity?.Rotation ?? IdentityRotation);
	if (!entity?.Parent) return { Position: position, Rotation: rotation };
	const parent = SceneWorldPose(entities, entities.find((entry) => entry.Name === entity.Parent));
	return { Position: parent.Rotation.Rotate(position).Add(parent.Position), Rotation: parent.Rotation.Mul(rotation).Normalized() };
}
