// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ModuleInterface } from "../../Engine/Modules/ModuleManager";

/**
 * The CSRender module of the engine: the engine's own renderer (@cse/render,
 * on three.js's WebGPU renderer), which replaces Babylon.js step by step;
 * until then the render worker draws with it when the page says
 * ?renderer=csr. A project without it has none of its code. This class marks
 * it loaded in every thread.
 */
export default class CSRenderModule extends ModuleInterface {
	public override SupportsDynamicReloading(): boolean {
		return false;
	}
}
