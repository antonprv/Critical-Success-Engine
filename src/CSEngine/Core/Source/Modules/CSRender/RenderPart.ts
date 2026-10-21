// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CsScene } from "@cse/render";
import { CsrRegistry, CsrWorkerScene } from "./CsrWorkerScene";

/**
 * The CSRender module's part in the render worker: its scene and its
 * registry of the game's entities. Reached through virtual:cse/part/CsRender,
 * only in a build with the module.
 */
export const Part = {
	Create: async (
		...args: Parameters<typeof CsrWorkerScene.Create>
	): Promise<{ Scene: CsrWorkerScene; Registry: CsrRegistry; }> => {
		const scene = await CsrWorkerScene.Create( ...args );

		return { Scene: scene, Registry: new CsrRegistry( scene.Csr ) };
	},
	Scene: CsScene,
};
