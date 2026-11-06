// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { RenderMsg } from "../Common/CommonEnums";
/** How edges are smoothed. */
export type Antialiasing = "msaa" | "fxaa" | "off";

/** Explicit experiments; throughput preserves the original uncapped loop. */
export type UncappedPacing = "throughput" | "yield" | "queue" | "cooperative"
	| "pipeline" | "pipeline-rhi" | "pipeline-batch" | "fork-fifo"
	| "fork-sync";

export type MainToRenderMessage =
	| {
		type: RenderMsg.Init;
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
		gl1Bare?: boolean;
		devMode: boolean;
		/**
		 * Use worker-scheduled frames instead of the display's clock
		 * (?uncapped).
		 */
		uncapped?: boolean;
		/** Experimental ?framePacing=, used only with uncapped. */
		uncappedPacing?: UncappedPacing;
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
		antialias?: Antialiasing;
		/**
		 * CSS size + DPR at transfer time; an OffscreenCanvas otherwise stays
		 * at the default 300x150.
		 */
		width: number;
		height: number;
		devicePixelRatio: number;
	}
	| {
		type: RenderMsg.Resize;
		width: number;
		height: number;
		devicePixelRatio: number
	}
	| { type: RenderMsg.SetInspectorVisible; visible: boolean };
