// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, test, UiLayer } from "./support/game";

test.describe( "Coin Hunt (sample game)", () => {
	test.beforeEach( async ( { game } ) => {
		await game.Open();
		await game.Play();
		await game.SwitchScene( /Coin Hunt/ );
	} );

	test( "shows the score and a running clock", async ( { game } ) => {
		await game.ExpectUi( "CoinHuntHud", "Coins", /^Coins: 0 \/ 9$/ );
		const first = Number(
			( await game.UiText( "CoinHuntHud", "Time" ) ).replace(
				"Time: ",
				"",
			),
		);
		await game.page.waitForTimeout( 2500 );
		const later = Number(
			( await game.UiText( "CoinHuntHud", "Time" ) ).replace(
				"Time: ",
				"",
			),
		);

		expect( first ).toBeLessThanOrEqual( 60 );
		expect( later ).toBeLessThan( first );
	} );

	test(
		"running into coins collects them one by one",
		async ( { game, page } ) => {
			await game.ExpectUi( "CoinHuntHud", "Coins", /^Coins: 0 \/ 9$/ );

			// the first coin is 9 m to the left of the start
			await page.keyboard.down( "KeyA" );
			await game.ExpectUi(
				"CoinHuntHud",
				"Coins",
				/^Coins: 1 \/ 9$/,
				30_000,
			);
			await page.keyboard.up( "KeyA" );

			// the next one is 18 m to the right
			await page.keyboard.down( "KeyD" );
			await game.ExpectUi(
				"CoinHuntHud",
				"Coins",
				/^Coins: 2 \/ 9$/,
				30_000,
			);
			await page.keyboard.up( "KeyD" );
		},
	);


	test(
		"the HUD is a UI document over the game; leaving the scene takes it "
			+ "away",
		async ( { game } ) => {
			await expect( game.UiWidget( "CoinHuntHud", "Coins" ) )
				.toBeVisible();
			await expect(
				game.page.locator(
					`${ UiLayer( "CoinHuntHud" ) } .win-window__title`,
				),
			).toHaveText( "Coin Hunt" );
			await game.SwitchScene( /Bouncing/ );
			await expect(
				game.page.locator( UiLayer( "CoinHuntHud" ) ),
			).toHaveCount( 0 );
		},
	);

	test(
		"the mouse stays captured through the restart (no menu pops up)",
		async ( { game, page } ) => {
			await page.keyboard.down( "KeyA" );
			await game.ExpectUi(
				"CoinHuntHud",
				"Coins",
				/^Coins: 1 \/ 9$/,
				30_000,
			);
			await page.keyboard.up( "KeyA" );

			await game.SwitchScene( /Coin Hunt/ ); // a reload through the menu
			await game.ExpectUi( "CoinHuntHud", "Coins", /^Coins: 0 \/ 9$/ );
			expect(
				await page.evaluate( () => document.pointerLockElement?.id ),
			)
				.toBe( "gameCanvas" );
		},
	);
} );

test(
	"when the clock runs out the game says so, and R starts over with "
		+ "every coin back",
	async ( { game, page } ) => {
		test.setTimeout( 90_000 );
		const roundSeconds = 20;

		// Exercise expiry through the real rules asset without waiting a full
		// minute of simulation on software-rendered, slower test machines.
		await page.context().route(
			"**/data/CoinHuntRules.csedata",
			( route ) => route.fulfill( { json: {
				FileVersion: 1,
				Type: "CoinHuntRules",
				Values: {
					TimeLimitSeconds: roundSeconds,
					TimeLimitChoices: [roundSeconds],
				},
			} } ),
		);
		await game.Open();
		await game.Play();
		await game.SwitchScene( /Coin Hunt/ );

		await page.keyboard.down( "KeyA" );
		await game.ExpectUi(
			"CoinHuntHud",
			"Coins",
			/^Coins: 1 \/ 9$/,
			30_000,
		);
		await page.keyboard.up( "KeyA" );

		await game.ExpectUi(
			"CoinHuntHud",
			"Time",
			/^TIME'S UP - R to restart$/,
			60_000,
		);
		await expect(
			game.toasts.filter( { hasText: "Time's up!" } ).first(),
		)
			.toBeVisible();

		await page.keyboard.press( "KeyR" );
		await game.ExpectUi(
			"CoinHuntHud",
			"Coins",
			/^Coins: 0 \/ 9$/,
			45_000,
		);
		const time = Number(
			( await game.UiText( "CoinHuntHud", "Time" ) ).replace(
				"Time: ",
				"",
			),
		);
		expect( time ).toBeGreaterThan( roundSeconds - 5 );
		expect( time ).toBeLessThanOrEqual( roundSeconds );
		await game.ExpectHud( /^Floor: / );
	},
);

