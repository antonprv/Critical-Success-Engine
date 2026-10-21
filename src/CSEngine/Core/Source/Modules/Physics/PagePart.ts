// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/**
 * The Physics module's part on the page: its worker (CSPhysics as WASM).
 * Reached through virtual:cse/part/PhysicsPage, only in a build with the
 * module.
 */
export const Part = {
	Spawn: (): Worker => new Worker(
		new URL( "../../Workers/PhysicsWorker.ts", import.meta.url ),
		{ type: "module" },
	),
};
