// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { SdfRenderReceiver } from "@cse/sdf/render";

/**
 * The Sdf module's part in the render worker: what draws the SDF world's
 * chunks and ray-marched edits. Reached through virtual:cse/part/SdfRender,
 * only in a build with the module.
 */
export const Part = {
	Receiver: SdfRenderReceiver,
	/** The world on CSRender: a chunk of its own, as CSRender is. */
	Csr: () => import( "@cse/sdf/csr" ),
};
