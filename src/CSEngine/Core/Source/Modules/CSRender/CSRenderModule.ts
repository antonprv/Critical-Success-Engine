// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ModuleInterface } from "../../Engine/Modules/ModuleManager";

/**
 * The CSRender module of the engine: the engine's own renderer (@cse/render,
 * on three.js's WebGPU renderer), what every game draws with (every build has
 * it, ProjectPlugin). This class marks it loaded in every thread.
 */
export default class CSRenderModule extends ModuleInterface {
	public override SupportsDynamicReloading(): boolean {
		return false;
	}
}
