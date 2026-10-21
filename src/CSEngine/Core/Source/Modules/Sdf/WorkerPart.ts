// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/**
 * The Sdf module's part on the page: its worker (the SDF world, its meshing).
 * Reached through virtual:cse/part/SdfWorker, only in a build with the module.
 */
export const Part = {
	Spawn: (): Worker => new Worker(
		new URL( "../../Workers/SdfWorker.ts", import.meta.url ),
		{ type: "module" },
	),
};
