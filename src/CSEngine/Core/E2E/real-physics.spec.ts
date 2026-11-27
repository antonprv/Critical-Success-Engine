// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, test } from "./support/game";

// Only runs with E2E_REAL_PHYSICS=1 (CI, after devops/build-physics.sh): the
// site built against the REAL CSPhysics wasm runtime.
test(
	"the real physics runtime boots and simulates: the player lands, runs and "
		+ "jumps",
	async ( { game, page } ) => {
		test.setTimeout( 120_000 );
		await game.Open();
		// served as the desktop shell serves it: cross-origin isolated
		expect( await page.evaluate( () => crossOriginIsolated ) ).toBe( true );
		await game.Play();
		// A missing scripts-wasm bundle must fail acceptance even when the
		// TypeScript mover and native physics continue to run.
		await game.ExpectHud( /^Ball height: -?\d+\.\d m$/, 45_000 );
		await game.SwitchScene( "Character test room" );

		await game.ExpectHud( /^Floor: Floor$/, 45_000 );

		await page.keyboard.down( "KeyW" );
		await game.ExpectHud( /^Speed: [1-9]\d*\.\d m\/s/ );
		await page.keyboard.up( "KeyW" );

		await expect.poll( async () => {
			await page.keyboard.press( "Space" );
			await page.waitForTimeout( 150 );
			return ( await game.HudLines() ).includes( "Floor: air" );
		}, { timeout: 30_000, intervals: [50] } ).toBe( true );
		// The shuttle can move underneath the player during the jump.
		await game.ExpectHud( /^Floor: (?!air$).+$/ );
		await game.ExpectHud( /^Speed: 0\.0 m\/s\s+Vertical: 0\.0$/ );
	},
);

test( "the FirstPerson player walks from the ramp onto the deck", async ( { game, page } ) => {
	await game.Open();
	await game.Play();
	await game.SwitchScene( "Character test room" );
	await game.ExpectHud( /^Floor: Floor$/, 45_000 );
	await game.Hold( "KeyA", 1000 );
	await page.keyboard.down( "KeyW" );
	try {
		await game.ExpectHud( /^Floor: Ramp$/ );
		await game.ExpectHud( /^Floor: Deck$/ );
	} finally {
		await page.keyboard.up( "KeyW" );
	}
	await game.ExpectHud( /^Floor: Deck$/ );
} );
