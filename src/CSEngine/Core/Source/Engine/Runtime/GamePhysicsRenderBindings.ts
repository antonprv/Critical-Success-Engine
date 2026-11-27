// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSEntityWorld } from "../Core/EntityWorld";
import type { CSPhysicsService } from "../Services/PhysicsService";
import type { CSRenderService } from "../Services/RenderService";

/** Relays physics binding changes only for interpolated world poses. */
export function ConnectPhysicsRenderBindings(
	physics: Pick<CSPhysicsService, "OnRenderBinding" | "Failed" | "NotifyRenderInterpolation">,
	world: Pick<CSEntityWorld, "Poses">,
	render: Pick<CSRenderService, "QueuePhysicsBinding">,
): void {
	physics.OnRenderBinding = ( id, binding, active ) => {
		render.QueuePhysicsBinding(
			id, binding, active && !physics.Failed
				&& world.Poses.Interpolated[binding.Slot] === 1,
		);
	};
	world.Poses.OnInterpolationChanged = ( slot ) => {
		physics.NotifyRenderInterpolation( slot );
	};
}
