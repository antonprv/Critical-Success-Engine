// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Quat } from "../../../../CSEngine/Core/Source/Engine/Math/Quat";
import { Vec3 } from "../../../../CSEngine/Core/Source/Engine/Math/Vec3";
import { IdentityRotation } from "./Orientation";
import type { FTextEntity } from "./SceneText";

export function SceneWorldPose(entities: readonly FTextEntity[], entity?: FTextEntity): { Position: Vec3; Rotation: Quat; } {
	const position = Vec3.FromTuple(entity?.Position ?? [0, 0, 0]);
	const rotation = Quat.FromTuple(entity?.Rotation ?? IdentityRotation);
	if (!entity?.Parent) return { Position: position, Rotation: rotation };
	const parent = SceneWorldPose(entities, entities.find((entry) => entry.Name === entity.Parent));
	return { Position: parent.Rotation.Rotate(position).Add(parent.Position), Rotation: parent.Rotation.Mul(rotation).Normalized() };
}
