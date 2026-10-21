/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { Page } from "@playwright/test";
import { expect, Game, test } from "./support/game";

// The engine's own renderer (CSRender, ?renderer=csr) next to Babylon.js: the
// same scene of boxes drawn by each, and the render worker says which drew.

interface Probe {
	Thread: string;
	Info(): { renderer?: string; };
}

/** What the render worker says draws its frames (its perf probe's info). */
async function Drawer( page: Page ): Promise<string> {
	for ( const worker of page.workers() ) {
		const renderer = await worker
			.evaluate( () => {
				const probe = ( globalThis as { __csePerf?: Probe; } )
					.__csePerf;

				return probe?.Thread === "Render"
					? String( probe.Info().renderer )
					: "";
			} )
			.catch( () => "" );

		if ( renderer ) {
			return renderer;
		}
	}
	return "";
}

const Cases = [
	[ "Babylon.js", "?scene=character-test&renderer=babylon", /^(?!CSRender)/ ],
	[
		"CSRender",
		"?scene=character-test&renderer=csr&gpu=webgl2",
		/^CSRender \(WebGL2\)$/,
	],
	// GLSL ES 1.00 on WebGL1, with its extensions, and with none at all
	[ "CSRender on WebGL1", "?scene=character-test&renderer=csr&gpu=webgl1", /^CSRender \(WebGL1\)$/ ],
	[ "CSRender on bare WebGL 1.0", "?scene=character-test&renderer=csr&gpu=webgl1&gl1ext=none", /^CSRender \(WebGL1\)$/ ],
] as const;

/** Whether the page's browser gives a WebGPU adapter. */
const HasWebGpu = ( page: Page ): Promise<boolean> => page.evaluate( async () => {
	const gpu = ( navigator as { gpu?: { requestAdapter(): Promise<unknown>; }; } )
		.gpu;

	return gpu !== undefined && await gpu.requestAdapter() !== null;
} );

// (no ?gpu=: the most advanced backend there is - WebGPU where the browser has it)
test( "CSRender draws the room on WebGPU, where the browser has it", async ( { game, page } ) => {
	await game.open( {
		query: "?scene=character-test&renderer=csr",
		// a browser without an adapter says so, and CSRender takes WebGL2
		allowedIssues: [ /No available adapters/ ],
	} );
	test.skip( !await HasWebGpu( page ), "no WebGPU adapter (headless, or no GPU)" );
	await game.play();
	await expect.poll(
		async () => Game.colourVariety( await game.scenePixels() ),
		{ timeout: 30_000 },
	).toBeGreaterThan( 5 );
	await expect.poll( () => Drawer( page ), { timeout: 30_000 } )
		.toBe( "CSRender (WebGPU)" );
} );

for ( const [ name, query, drawer ] of Cases ) {
	test( `${ name } draws the room's boxes`, async ( { game, page } ) => {
		await game.open( { query } );
		await game.play();
		await expect.poll(
			async () => Game.colourVariety( await game.scenePixels() ),
			{ timeout: 30_000 },
		).toBeGreaterThan( 5 );
		await expect.poll( () => Drawer( page ), { timeout: 30_000 } )
			.toMatch( drawer );
	} );
}
