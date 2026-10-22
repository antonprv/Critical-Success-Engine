// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, test, type Page } from "@playwright/test";

// Splats and splat grass in the demo, in both tiers: balls rolling over the
// grass scene's grass press it flat where they are (it stands up again behind
// them); splats thrown at the splats scene's wall (its face at x = 3.6) pile
// up on it, half merged with it, half on a layer of their own.

interface Demo {
	world: {
		Field: {
			Distance( x: number, y: number, z: number ): number;
			LastLayer: number;
		};
	};
	Layers(): {
		grass: {
			Count: number;
			Drawn: number;
			Field: { FlatAt( x: number, z: number ): number; };
		} | null;
		balls: { Balls: Array<{ position: { x: number; z: number; }; }>; }
			| null;
		thrower: { Landed: number; } | null;
	};
}

async function Open( page: Page, url: string ): Promise<string[]> {
	const errors: string[] = [];

	page.on( "pageerror", ( error ) => errors.push( error.message ) );
	await page.goto( url );
	await page.waitForFunction( () => "sdfReady" in window );
	return errors;
}

// Babylon's tiers, and CSRender's (?renderer=csr)
/**
 * CSRender's tier B drawn at half the pixels each way: on SwiftShader (the
 * CPU's rasterizer) its frame takes seconds; what is checked doesn't change.
 */
function Half( tier?: string, renderer?: string ): string {
	return renderer === "csr" && tier === "gl" ? "&dpr=0.5" : "";
}

for ( const [ tier, renderer ] of [
	[ "gl", "" ],
	[ "mesh", "" ],
	[ "gl", "csr" ],
	[ "mesh", "csr" ],
] ) {
	test(
		"balls press the grass flat as they roll "
			+ `(tier ${ tier }${ renderer ? `, ${ renderer }` : "" })`,
		async ( { page } ) => {
			// its shaders compile on SwiftShader for a minute or so
			test.setTimeout( Half( tier, renderer ) ? 300_000 : 120_000 );
			const errors = await Open(
				page,
				`/?scene=grass&tier=${ tier }&renderer=${ renderer }`
					+ Half( tier, renderer ),
			);

			await expect.poll( () => page.evaluate(
				() => ( window as unknown as {
					sdfDemo: Demo;
				} ).sdfDemo.Layers().grass?.Count ?? 0,
			) ).toBeGreaterThan( 1000 );
			await page.waitForTimeout( 1500 );

			const state = await page.evaluate( () => {
				const layers = ( window as unknown as {
					sdfDemo: Demo;
				} ).sdfDemo.Layers();
				const field = layers.grass!.Field;

				return {
					drawn: layers.grass!.Drawn,
					under: layers.balls!.Balls.map(
						( ball ) => field.FlatAt(
							ball.position.x,
							ball.position.z,
						),
					),
					// the middle of the field, away from the balls' loops
					away: field.FlatAt( -5, -5 ),
				};
			} );

			expect( state.drawn ).toBeGreaterThan( 0 );
			// under every ball on the grass the blades lie down
			expect( state.under.filter( ( flat ) => flat > 0.5 ).length )
				.toBeGreaterThanOrEqual( 3 );
			expect( state.away ).toBe( 0 );
			expect( errors ).toEqual( [] );
		},
	);

	test(
		"splats thrown at a wall pile up on it "
			+ `(tier ${ tier }${ renderer ? `, ${ renderer }` : "" })`,
		async ( { page } ) => {
			// its shaders compile on SwiftShader for a minute or so
			test.setTimeout( Half( tier, renderer ) ? 300_000 : 120_000 );
			const errors = await Open(
				page,
				`/?scene=splats&tier=${ tier }&renderer=${ renderer }`
					+ Half( tier, renderer ),
			);
			// points just in front of the wall's face: inside the pile, or air
			const Pile = (): Promise<
				{ inside: number; layers: number[]; landed: number; }
			> => page.evaluate( () => {
				const demo = ( window as unknown as {
					sdfDemo: Demo;
				} ).sdfDemo;
				const field = demo.world.Field;
				const layers = new Set<number>();
				let inside = 0;

				for ( let y = 0.2; y <= 3; y += 0.2 ) {
					for ( let z = -2; z <= 2; z += 0.2 ) {
						if ( field.Distance( 3.5, y, z ) < 0 ) {
							inside++;
							layers.add( field.LastLayer );
						}
					}
				}
				return {
					inside,
					layers: [ ...layers ].sort(),
					landed: demo.Layers().thrower!.Landed,
				};
			} );

			const first = await Pile();

			// before any landed, only air there
			expect( first.landed > 0 || first.inside === 0 ).toBe( true );
			await expect.poll(
				async () => ( await Pile() ).landed,
				{ timeout: 60_000 },
			)
				.toBeGreaterThan( 12 );

			// merged with the wall (its layer, the first) and on their own (the
			// second) - soon (a slow page lands a dozen at once)
			await expect.poll(
				async () => ( await Pile() ).layers,
				{ timeout: 60_000 },
			).toEqual( [ 0, 1 ] );
			expect( ( await Pile() ).inside ).toBeGreaterThan( 5 );
			expect( errors ).toEqual( [] );
		},
	);
}
