// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	CsrRegistry,
	CsrWorkerScene,
} from "./CsrWorkerScene";

/**
 * The CSRender module's part in the render worker: its scene and its
 * registry of the game's entities. Reached through virtual:cse/part/CsRender,
 * only in a build with the module; the renderer itself (three.js) is a chunk
 * of its own, fetched only when the page asks for CSRender (?renderer=csr),
 * so a game drawn with Babylon.js doesn't download it.
 */
export const Part = {
	Create: async (
		...args: Parameters<typeof CsrWorkerScene.Create>
	): Promise<{ Scene: CsrWorkerScene; Registry: CsrRegistry; }> => {
		const csr = await import( "./CsrWorkerScene" );
		const scene = await csr.CsrWorkerScene.Create( ...args );

		return {
			Scene: scene,
			Registry: new csr.CsrRegistry(
				scene.Csr,
				() => scene.Models(),
				scene.Instancing,
			),
		};
	},
};
