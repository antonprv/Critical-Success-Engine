// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { ISdfMeshWorkerPort } from "./SdfMeshWorkers";

/**
 * A new mesh worker, for CSSdfMeshWorkers' spawn. The URL is resolved next to
 * this file, so bundlers (Vite) build the worker with the package.
 */
export function CreateMeshWorker(): ISdfMeshWorkerPort {
	return new Worker(
		new URL( "./MeshWorker.ts", import.meta.url ),
		{ type: "module" },
	) as unknown as ISdfMeshWorkerPort;
}
