// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Part as BakedLighting } from "virtual:cse/part/BakedLightingRender";

import type {
	CsrRegistry,
	CsrWorkerScene,
} from "./CsrWorkerScene";

/**
 * The CSRender module's part in the render worker: its scene and its
 * registry of the game's entities. Reached through virtual:cse/part/CsRender
 * (every build has the module); the renderer itself (three.js) is a chunk of
 * its own, fetched by the render worker.
 */
export const Part = {
	Create: async (
		...args: Parameters<typeof CsrWorkerScene.Create>
	): Promise<{ Scene: CsrWorkerScene; Registry: CsrRegistry; }> => {
		const csr = await import( "./CsrWorkerScene" );
		const scene = await csr.CsrWorkerScene.Create( ...args );
		const lighting = BakedLighting;

		if ( lighting ) {
			scene.LoadProbeLighting = async ( source, signal ) => lighting.LoadProbeField(
				await scene.Models(), new URL( source.manifestUrl, self.location.href ),
				source.expected, signal,
			);
		}

		const registry = new csr.CsrRegistry(
			scene.Csr,
			() => scene.Models(),
			scene.Instancing,
			!!args[0].physicsPort && !!args[0].applyPhysicsPoses,
			scene.InstanceUpload,
			true,
			lighting ? async ( source, signal ) => lighting.LoadSurface(
				await scene.Models(), new URL( source.manifestUrl, self.location.href ),
				source.expected, source.path, signal,
			) : undefined,
		);

		registry.UseBatch( scene.WantsBatch() );
		return {
			Scene: scene,
			Registry: registry,
		};
	},
};
