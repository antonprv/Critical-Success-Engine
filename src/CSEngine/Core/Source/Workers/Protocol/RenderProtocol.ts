// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { RenderMsg } from "../Common/CommonEnums";
/** How edges are smoothed. */
export type Antialiasing = "msaa" | "fxaa" | "off";

export type MainToRenderMessage =
	| {
		type: RenderMsg.Init;
		canvas: OffscreenCanvas;
		gameLogicPort: MessagePort;
		/** The SDF worker's chunks (SdfToRender), if there is one. */
		sdfPort?: MessagePort;
		/**
		 * What draws: Babylon.js (the default), or CSRender (?renderer=csr,
		 * in a build with the CSRender module).
		 */
		renderer?: "babylon" | "csr";
		/** CSRender's backend (?gpu=webgpu|webgl2; else the best there is). */
		gpu?: string | null;
		gl1Bare?: boolean;
		devMode: boolean;
		/**
		 * Draw as fast as possible instead of at the display's rate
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
