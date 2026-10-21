// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ModuleInterface } from "../../Engine/Modules/ModuleManager";

/**
 * The Physics module of the engine: rigid bodies, colliders and character
 * movement (CSPhysics, our Bepu fork, as WASM in its own worker). A project
 * without it has none of its code, workers or files: its parts are loaded only
 * behind the build's Physics flag (ModuleRules.ts). This class marks it loaded
 * in every thread.
 */
export default class PhysicsModule extends ModuleInterface {
	public override SupportsDynamicReloading(): boolean {
		return false;
	}
}
