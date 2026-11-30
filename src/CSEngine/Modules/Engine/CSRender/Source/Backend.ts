// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** The GPU API CSRender draws with. */
export type CsBackend = "WebGPU" | "WebGL2" | "WebGL1";

/** What is asked for: the most advanced there is, or one of them. */
export type BackendChoice = "auto" | "webgpu" | "webgl2" | "webgl1";

/** The part of `navigator.gpu` the choice needs. */
export interface GpuLike {
	requestAdapter(): Promise<unknown>;
}

/** What the page's `?renderer=csr&gpu=...` says (anything else: auto). */
export function BackendChoiceOf( value: string | null ): BackendChoice {
	return value === "webgpu" || value === "webgl2" || value === "webgl1"
		? value
		: "auto";
}

/**
 * The backend to draw with: always the most advanced one the browser has -
 * WebGPU when it gives an adapter, else WebGL2 (a game portal's browser may be
 * an old Chromium without WebGPU). Asking for WebGPU where there is none falls
 * back too. (Where WebGL2 is missing as well, the renderer finds it out from
 * the canvas and takes WebGL1.)
 */
export async function ChooseBackend(
	wanted: BackendChoice,
	gpu: GpuLike | undefined = ( globalThis.navigator as
		| { gpu?: GpuLike; }
		| undefined )?.gpu,
): Promise<CsBackend> {
	if ( wanted === "webgl1" ) {
		return "WebGL1";
	}
	if ( wanted === "webgl2" || !gpu ) {
		return "WebGL2";
	}
	try {
		return await gpu.requestAdapter() ? "WebGPU" : "WebGL2";
	} catch {
		return "WebGL2";
	}
}

/** Desktop games require WebGPU; they never fall back to WebGL. */
export async function RequireWebGPUBackend(
	gpu: GpuLike | undefined = (
		globalThis.navigator as { gpu?: GpuLike; } | undefined
	)?.gpu,
): Promise<"WebGPU"> {
	const backend = await ChooseBackend( "webgpu", gpu );

	if ( backend !== "WebGPU" ) {
		throw new Error( "Desktop games require WebGPU; no adapter." );
	}
	return backend;
}
