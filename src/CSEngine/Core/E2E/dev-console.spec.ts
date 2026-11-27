// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DecodeTrace } from "../Source/Engine/Diagnostics/CseTrace";
import { ETraceKind, TraceStride } from "../Source/Engine/Diagnostics/Trace";
import { expect, test, UiLayer } from "./support/game";

// A Test build (the "console" variant): the developer console, Unreal's, on the
// console key.
const shots = process.env["CONSOLE_SHOTS"]
	?? join( tmpdir(), "cse-console-shots" );

test.describe( "the developer console in a Test build", () => {
	test(
		"opens on ~ in two sizes, completes, runs stat overlays and frame "
			+ "limits, records a trace",
		async ( { game } ) => {
			const page = game.page;

			await game.Open();
			await game.Play();
			const console = page.locator( UiLayer( "EngineConsole" ) );
			const input = console.locator( ".dev-console__text" );

			// ~: the input line at the bottom; the game takes no keys while it
			// is up
			await page.keyboard.press( "Backquote" );
			await expect( console.locator( ".dev-console--typing" ) )
				.toBeVisible();
			await expect( input ).toBeFocused();
			await input.pressSequentially( "stat f" );
			await expect(
				console.locator( ".dev-console__completion" ).first(),
			)
				.toContainText( "stat fps" );
			await expect( console.locator( ".dev-console__ghost" ) )
				.toContainText( "stat fps" );
			await page.screenshot(
				{ path: join( shots, "console-typing.png" ) },
			);
			await page.keyboard.press( "Tab" );
			await expect( input ).toHaveValue( "stat fps" );
			await page.keyboard.press( "Enter" );
			// the one-line console closes after a command; the overlay shows
			// the frame rate
			await expect( console ).toHaveCount( 0 );
			const stats = page.locator( UiLayer( "EngineStats" ) );

			await expect( stats.locator( ".stat-overlay__row" ).first() )
				.toContainText( /FPS$/u, { timeout: 10_000 } );

			// ~ ~: the big console, the log over three quarters of the screen
			await page.keyboard.press( "Backquote" );
			await page.keyboard.press( "Backquote" );
			await expect(
				console.locator( ".dev-console--open .dev-console__log" ),
			).toBeVisible();
			await input.fill( "stat unit | stat unitgraph" );
			await page.keyboard.press( "Enter" );
			await expect(
				console.locator(
					".dev-console__line",
					{ hasText: "Cmd: stat unit | stat unitgraph" },
				),
			).toBeVisible();
			await expect( stats ).toContainText( "Frame:" );
			await expect(
				stats.locator( ".stat-overlay__graph polyline" ).first(),
			)
				.toBeVisible( { timeout: 10_000 } );
			for ( const command of [
				"t.MaxFPS 120",
				"t.MaxFPS",
				"r.VSync ?",
				"help",
			] ) {
				await input.fill( command );
				await page.keyboard.press( "Enter" );
			}
			await expect(
				console.locator(
					".dev-console__line",
					{ hasText: "t.MaxFPS = \"120\"      LastSetBy: Console" },
				),
			).toBeVisible();
			await expect(
				console.locator(
					".dev-console__line",
					{ hasText: "HELP for 'r.VSync':" },
				),
			).toBeVisible();
			await expect(
				console.locator(
					".dev-console__line",
					{ hasText: "Trace.Start - " },
				),
			).toBeVisible();
			// the console is over the stat overlays, as Unreal draws its
			// console last
			const top = await page.evaluate( () => {
				const box = document.querySelector( ".stat-overlay__row" )!
					.getBoundingClientRect();

				return document.elementFromPoint( box.left + 2, box.top + 2 )
					?.closest( "[data-ui]" )
					?.getAttribute( "data-ui" );
			} );

			expect( top ).toBe( "EngineConsole" );
			await page.screenshot(
				{ path: join( shots, "console-open.png" ) },
			);

			// a trace of every thread, saved by the server into the project's
			// Saved/Profiling
			await input.fill( "Trace.Start" );
			await page.keyboard.press( "Enter" );
			await expect(
				console.locator(
					".dev-console__line",
					{ hasText: /^Trace started \(\d+ threads\)\.$/u },
				),
			).toBeVisible();
			// Software rendering needs a longer window to record a useful trace.
			await page.waitForTimeout( 3000 );
			await input.fill( "Trace.Stop" );
			await page.keyboard.press( "Enter" );
			const saved = console.locator(
				".dev-console__line",
				{ hasText: /^Trace stopped: \d+ threads, .* Saved to / },
			);

			await expect( saved ).toBeVisible( { timeout: 30_000 } );
			const file = ( ( await saved.textContent() )
			?? "" ).replace( /^.* Saved to /u, "" ).trim();

			expect( file )
				.toMatch( /[\\/]Saved[\\/]Profiling[\\/]Trace-.*\.csetrace$/u );
			const trace = DecodeTrace( new Uint8Array( readFileSync( file ) ) );
			const threads = trace.Threads.map( ( thread ) => thread.Thread );

			expect( threads )
				.toEqual(
					expect.arrayContaining(
						["Main", "Render", "GameLogic", "Ui"],
					),
				);
			const render = trace.Threads.find(
				( thread ) => thread.Thread === "Render",
			)!;
			let frames = 0;

			for ( let i = 0; i < render.Events.length; i += TraceStride ) {
				frames += render.Events[i] === ETraceKind.Frame ? 1 : 0;
			}
			expect( frames ).toBeGreaterThan( 20 );

			// Esc on an empty line closes it; stat none takes the overlays away
			await input.fill( "stat none" );
			await page.keyboard.press( "Enter" );
			await expect( stats ).toHaveCount( 0 );
			await page.keyboard.press( "Escape" );
		},
	);
} );
