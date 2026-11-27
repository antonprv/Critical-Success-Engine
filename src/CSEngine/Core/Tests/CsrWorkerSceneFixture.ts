// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { vi } from "vitest";
import type { RendererLike } from "@cse/render";
import type { CsrWorkerScene } from "../Source/Modules/CSRender/CsrWorkerScene";
import { ERenderMsg } from "../Source/Workers/Common/CommonEnums";

/**
 * three.js's renderer stood in for, on a WebGL2 context whose fences the test
 * signals.
 */
export function Three() {
	const busy = { frames: 0 };
	const three: RendererLike & Record<string, unknown> = {
		// uncapped, the frames not shown go into a target of the canvas's size
		setRenderTarget: vi.fn(),
		getDrawingBufferSize: vi.fn(
			( size: { set( x: number, y: number ): unknown; } ) => size.set(
				64,
				48,
			),
		),
		init: vi.fn( async () => undefined ),
		setPixelRatio: vi.fn(),
		setSize: vi.fn(),
		render: vi.fn(),
		compileAsync: vi.fn( async () => undefined ),
		dispose: vi.fn(),
		shadowMap: { enabled: false },
		info: { render: { drawCalls: 2, triangles: 24 } },
		backend: {},
	};

	return { three, busy, Make: () => three };
}

export const Init = ( more: Record<string, unknown> = {} ) => ( {
	type: ERenderMsg.Init,
	// (a WebGL2 context, as a browser without WebGPU has)
	canvas: {
		width: 1600,
		height: 900,
		getContext: () => ( {} ),
	} as unknown as OffscreenCanvas,
	gameLogicPort: {} as MessagePort,
	devMode: false,
	width: 800,
	height: 450,
	devicePixelRatio: 2,
	...more,
} ) as Parameters<typeof CsrWorkerScene.Create>[0];
