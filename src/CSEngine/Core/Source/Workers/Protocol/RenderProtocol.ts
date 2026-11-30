// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { ERenderMsg } from "../Common/CommonEnums";
/** How edges are smoothed. */
export type FAntialiasing = "msaa" | "fxaa" | "off";

export type FMainToRenderMessage =
	| {
		type: ERenderMsg.Init;
		canvas: OffscreenCanvas;
		gameLogicPort: MessagePort;
		/** Optional direct physics snapshots (diagnostic bring-up). */
		physicsPort?: MessagePort;
		/**
		 * Experimental application; the receive-only channel leaves this off.
		 */
		applyPhysicsPoses?: boolean;
		/** The SDF worker's chunks (SdfToRender), if there is one. */
		sdfPort?: MessagePort;
		/** CSRender's backend (?gpu=webgpu|webgl2; else the best there is). */
		gpu?: string | null;
		/** Desktop games require WebGPU; browsers keep automatic fallback. */
		requireWebGpu?: boolean;
		gl1Bare?: boolean;
		devMode: boolean;
		/**
		 * Use worker-scheduled frames instead of the display's clock
		 * (?uncapped).
		 */
		uncapped?: boolean;
		/** The sun's shadows in SDF scenes (?shadows=off: none). */
		shadows?: boolean;
		/**
		 * The SDF world and the meshes occluding each other (?sdfao=off:
		 * not).
		 */
		sdfOcclusion?: boolean;
		/**
		 * Smooth edges: "fxaa" (the default: one cheap pass over the finished
		 * frame), "msaa" (multisampling, a cheaper pass over the finished
		 * frame) or "off" (?aa=).
		 */
		antialias?: FAntialiasing;
		/**
		 * CSS size + DPR at transfer time; an OffscreenCanvas otherwise stays
		 * at the default 300x150.
		 */
		width: number;
		height: number;
		devicePixelRatio: number;
	}
	| {
		type: ERenderMsg.Resize;
		width: number;
		height: number;
		devicePixelRatio: number
	}
	| { type: ERenderMsg.SetInspectorVisible; visible: boolean };

/** @deprecated Use FMainToRenderMessage. */
export type { FMainToRenderMessage as MainToRenderMessage };

/** @deprecated Use FAntialiasing. */
export type { FAntialiasing as Antialiasing };
