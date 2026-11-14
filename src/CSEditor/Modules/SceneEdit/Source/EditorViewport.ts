// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CsRenderer } from "../../../../CSEngine/Modules/Engine/CSRender/Source/CsRenderer";
import { CsScene } from "../../../../CSEngine/Modules/Engine/CSRender/Source/CsScene";

/** A live editor view on the CSRender already in this worktree. */
export interface EditorView {
	Stop(): void;
}

/** Opens one CsScene on the canvas. Static glTF draws are not spawned here. */
export async function MountEditorViewport(canvas: HTMLCanvasElement): Promise<EditorView> {
	const renderer = await CsRenderer.Create(canvas);
	const scene = new CsScene();
	scene.SetClearColor(0.12, 0.13, 0.15);
	let handle = 0;
	const draw = (): void => {
		const width = canvas.clientWidth;
		const height = canvas.clientHeight;
		if (width > 0 && height > 0) {
			scene.SetAspect(width / Math.max(1, height));
		}
		renderer.Render(scene);
		handle = requestAnimationFrame(draw);
	};
	handle = requestAnimationFrame(draw);
	return {
		Stop(): void {
			cancelAnimationFrame(handle);
			renderer.Dispose();
		},
	};
}
