// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSTask } from "@cse/task";
import { DefaultGravity } from "../../Workers/Common/EngineConstants";
import { FVec3 } from "../Math/Vec3";
import { MissingModule } from "../Modules/MissingModule";
import type { CSPhysicsService } from "./PhysicsService";

/**
 * `this.Engine.Physics` in a build without the Physics module: ready at
 * once, a scene's reset and a frame's flush do nothing (and, as without a
 * physics worker, there are no fixed physics steps); a body, a character or
 * a query - a component's or a script's - says the module is missing.
 */
export function MissingPhysics(): CSPhysicsService {
	return MissingModule<CSPhysicsService>( "Physics", {
		Gravity: new FVec3( ...DefaultGravity ),
		Ready: true,
		Failed: false,
		FailureMessage: "",
		FixedDelta: 1 / 60,
		OnStep: null,
		OnReady: null,
		Flush: () => undefined,
		ResetWorld: async () => undefined,
		ResetLegacyWorld: async () => undefined,
		Sync: () => CSTask.CompletedTask,
		GetKind: () => undefined,
		HandleMessage: () => undefined,
	} );
}
