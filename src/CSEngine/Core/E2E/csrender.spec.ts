// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { Page } from "@playwright/test";
import { expect, Game, test } from "./support/game";

// The engine's own renderer (CSRender, ?renderer=csr) next to Babylon.js: the
// same scene of boxes drawn by each, and the render worker says which drew.

/** What the render worker says draws its frames (its perf probe's info). */
async function Drawer( page: Page ): Promise<string> {
	for ( const worker of page.workers() ) {
		const info = await worker.evaluate( () => (
			globalThis as { __csePerf?: { Thread: string; Info(): { renderer?: string; }; }; }
		).__csePerf ).then( ( probe ) => probe ?? null ).catch( () => null );

		if ( info ) {
			const renderer = await worker.evaluate( () => {
				const probe = ( globalThis as { __csePerf?: { Thread: string; Info(): { renderer?: string; }; }; } ).__csePerf!;

				return probe.Thread === "Render" ? String( probe.Info().renderer ) : "";
			} );

			if ( renderer ) {
				return renderer;
			}
		}
	}
	return "";
}

for ( const [ name, query, drawer ] of [
	[ "Babylon.js", "?scene=character-test", /^(?!CSRender)/ ],
	[ "CSRender", "?scene=character-test&renderer=csr", /^CSRender \(WebGL2\)$/ ],
] as const ) {
	test( `${ name } draws the room's boxes`, async ( { game, page } ) => {
		await game.open( { query } );
		await game.play();
		await expect.poll(
			async () => Game.colourVariety( await game.scenePixels() ),
			{ timeout: 30_000 },
		).toBeGreaterThan( 5 );
		await expect.poll( () => Drawer( page ), { timeout: 30_000 } ).toMatch( drawer );
	} );
}
