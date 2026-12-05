// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	expect,
	test as base,
	type Locator,
	type Page,
} from "@playwright/test";
import { PNG } from "pngjs";
import {
	ReadProjectServerLogWarnings,
	ReadProjectGameLogWarnings,
} from "../../BuildTools/ProjectLogPlugin";
import { ResolveProject } from "../../BuildTools/ProjectResolution";
import { RegistryPath } from "../../BuildTools/Projects";
import { SimulatePointerLock } from "./pointer-lock";

/**
 * An upload still aimed at the old shared receiver is cancelled when the page
 * closes. It is not a failure of the site. Warnings are read from the
 * project's Saved/Logs/Server.log and Game.log.
 */
const LogSinkUrl = "http://127.0.0.1:4790";

function ProjectDirectory(): string {
	const root = resolve(
		dirname( fileURLToPath( import.meta.url ) ),
		"../..",
	);

	return ResolveProject( process.env["CSE_PROJECT"], {
		Registry: RegistryPath(),
		Default: resolve( root, "Samples/GamesSample.cseproject" ),
	} ).Directory;
}

/**
 * A UI document on screen by its Id - not one still fading out (a leaving
 * layer is inert), so there is one per Id.
 */
export function UiLayer( id: string ): string {
	return `.cse-ui-host [data-ui="${ id }"]:not([inert])`;
}

/** The lines of the HUD: the cells of the hints document's list. */
const HudLines = `${ UiLayer( "EngineHints" ) } [role=gridcell]`;

export type LockMode = "simulated" | "real";

export interface OpenOptions {
	/**
	 * "simulated" (default): browser pointer-lock rules without the real lock.
	 * "real": the browser's own.
	 */
	lock?: LockMode;
	/**
	 * Console messages / log lines that are expected for this test and must not
	 * fail it (matched against the text).
	 */
	allowedIssues?: RegExp[];
	/** The page's switches: "?scene=...&gpu=webgl1". */
	query?: string;
}

/**
 * What a player does on the page - plus the checks that no browser console
 * error, warning or failed request went unnoticed.
 */

export class Game {
	public readonly issues: string[] = [];

	private _allowed: RegExp[] = [];

	public constructor( public readonly page: Page ) {
		page.on(
			"pageerror",
			( error ) => this.NoteInternal( `pageerror: ${ error.message }` ),
		);
		page.on( "console", ( message ) => {
			if ( message.type() === "error" || message.type() === "warning" ) {
				this.NoteInternal(
					`console.${ message.type() }: ${ message.text() }`,
				);
			}
		} );
		page.on( "requestfailed", ( request ) => {
			const reason = request.failure()?.errorText ?? "?";

			// A log upload still in flight when the page goes away is cancelled
			// by the browser - not a failure of the site.
			if ( request.url().startsWith( LogSinkUrl )
				&& reason.includes( "ERR_ABORTED" ) ) {
				return;
			}
			this.NoteInternal(
				`request failed: ${ request.url() } (${ reason })`,
			);
		} );
		page.on( "crash", () => this.NoteInternal( "PAGE CRASHED" ) );
	}

	private NoteInternal( issue: string ): void {
		if ( !this._allowed.some( ( pattern ) => pattern.test( issue ) ) ) {
			this.issues.push( issue );
		}
	}

	//#region page structure

	public get playButton(): Locator {
		return this.page.getByRole( "button", { name: /^(Play|Resume)$/ } );
	}

	/**
	 * The engine's screens are UI documents (the UI plugin's EngineLoading and
	 * EnginePauseMenu).
	 */
	public get loadingOverlay(): Locator {
		return this.page.locator( UiLayer( "EngineLoading" ) );
	}

	public get menu(): Locator {
		return this.page.locator(
			UiLayer( "EnginePauseMenu" ),
		);
	}

	/**
	 * The HUD's lines: the rows of the engine's hints document (EngineHints,
	 * top left), which shows the HUD while the game plays.
	 */
	public get hud(): Locator {
		return this.page.locator( HudLines );
	}

	/**
	 * The menu or the game HUD - whichever shows up first (they can overlap for
	 * a moment while the menu fades out).
	 */
	public get menuOrHud(): Locator {
		return this.menu.or( this.hud.first() ).first();
	}

	/** Toasts: the messages of the engine's toasts document (bottom right). */
	public get toasts(): Locator {
		return this.page.locator(
			`${ UiLayer( "EngineToasts" ) } .win-toast`,
		);
	}

	public get canvas(): Locator {
		return this.page.locator( "#gameCanvas" );
	}

	public SceneItem( name: string | RegExp ): Locator {
		return this.menu.locator( ".win-listview__row", { hasText: name } );
	}

	//#endregion

	//#region opening

	/**
	 * Opens the site like a visitor: navigates, waits until the game is either
	 * running (HUD) or waiting for a click (menu).
	 */
	public async Open( options: OpenOptions = {} ): Promise<void> {
		this._allowed = options.allowedIssues ?? [];
		if ( ( options.lock ?? "simulated" ) === "simulated" ) {
			await this.page.addInitScript( SimulatePointerLock );
		}

		await this.page.goto( `/${ options.query ?? "" }` );
		await expect(
			this.page.locator(
				`#boot-splash, ${ UiLayer( "EngineLoading" ) }, `
					+ `${ UiLayer( "EnginePauseMenu" ) }, ${ HudLines }`,
			).first(),
		).toBeVisible();
		await expect( this.menuOrHud ).toBeVisible( { timeout: 45_000 } );
	}

	/**
	 * Gets the player into the game: while the menu is up it clicks Play/Resume
	 * (a real click - that is the user gesture the browser demands), and it is
	 * done when the HUD shows without the menu. Polls instead of clicking once,
	 * because the menu can be fading out (the game already took the mouse back
	 * by itself) at the moment of the first look.
	 */
	public async Play(): Promise<void> {
		await expect.poll(
			async () => {
				if ( !( await this.menu.isVisible() )
					&& ( await this.hud.first()
						.isVisible() ) ) {
					return "playing";
				}
				if ( await this.playButton.isVisible() ) {
					await this.playButton.click( { timeout: 2_000 } )
						.catch( () => undefined );
				}
				return "waiting";
			},
			{
				timeout: 45_000,
				intervals: [150, 250, 500],
				message: "the game starts (menu closed, HUD visible)",
			},
		).toBe( "playing" );
	}

	public async HudLines(): Promise<string[]> {
		return ( await this.hud.allTextContents() ).map(
			( line ) => line.trim(),
		);
	}

	/**
	 * Waits until some HUD line matches (HUD text arrives a few times per
	 * second).
	 */
	public async ExpectHud( pattern: RegExp, timeout = 20_000 ): Promise<void> {
		await expect.poll(
			async () => ( await this.HudLines() ).find(
				( line ) => pattern.test( line ),
			) ?? null,
			{ timeout, message: `HUD line ${ pattern }` },
		).not.toBeNull();
	}

	/**
	 * A widget of a UI document on screen (the UI plugin's layer over the
	 * game).
	 */
	public UiWidget( document: string, widget: string ) {
		return this.page.locator(
			`${ UiLayer( document ) } [data-name="${ widget }"]`,
		);
	}

	public async UiText( document: string, widget: string ): Promise<string> {
		return ( ( await this.UiWidget( document, widget ).textContent() )
			?? "" ).trim();
	}

	/** Waits until a UI document's widget reads what the pattern says. */
	public async ExpectUi(
		document: string,
		widget: string,
		pattern: RegExp,
		timeout = 20_000,
	): Promise<void> {
		await expect( this.UiWidget( document, widget ) )
			.toHaveText( pattern, { timeout } );
	}

	public async HudLine( pattern: RegExp ): Promise<string> {
		const line = ( await this.HudLines() ).find(
			( candidate ) => pattern.test( candidate ),
		);

		if ( !line ) {
			throw new Error(
				`no HUD line matches ${ pattern }; `
					+ `HUD: ${ JSON.stringify( await this.HudLines() ) }`,
			);
		}
		return line;
	}

	//#endregion

	//#region input

	public async Hold( key: string, milliseconds: number ): Promise<void> {
		await this.page.keyboard.down( key );
		await this.page.waitForTimeout( milliseconds );
		await this.page.keyboard.up( key );
	}

	/**
	 * Esc: the browser releases the pointer lock and the game shows its menu.
	 */
	public async PressEscape(): Promise<void> {
		await this.page.keyboard.press( "Escape" );
		await expect( this.menu ).toBeVisible( { timeout: 10_000 } );
	}

	/**
	 * Opens the menu (Esc), picks a scene by name, waits for it to load and for
	 * the game to hand control back (after a click if the browser asks for
	 * one).
	 */
	public async SwitchScene( name: string | RegExp ): Promise<void> {
		await this.PressEscape();
		await this.SceneItem( name ).click();
		await expect( this.menuOrHud ).toBeVisible( { timeout: 45_000 } );
		await this.Play();
	}

	//#endregion

	//#region pixels

	/**
	 * Screenshot of the page as raw pixels - the canvas is a WebGL surface in a
	 * worker, so this is what the player sees.
	 */
	public async Pixels(): Promise<PNG> {
		return PNG.sync.read(
			await this.page.screenshot(
				{ animations: "disabled", timeout: 60_000 },
			),
		);
	}

	/**
	 * The 3D scene alone: a screenshot with the UI documents hidden, so their
	 * panels (and a toast coming or going) don't count as the scene's pixels.
	 */
	public async ScenePixels(): Promise<PNG> {
		return PNG.sync.read(
			await this.page.screenshot( {
				animations: "disabled",
				timeout: 60_000,
				style: ".cse-ui-host { visibility: hidden !important; }",
			} ),
		);
	}

	/**
	 * Pixels matching `predicate`, with their count, centre and vertical
	 * extent. `fromY` skips the top of the page, where the HUD text and toast
	 * notifications are drawn (they are white too).
	 */
	public static Find(
		png: PNG,
		predicate: ( r: number, g: number, b: number ) => boolean,
		fromY = 0,
	): {
		count: number;
		centerX: number;
		centerY: number;
		minY: number;
		maxY: number;
	} {
		let count = 0,
			sumX = 0,
			sumY = 0,
			minY = Infinity,
			maxY = -Infinity;

		for ( let y = fromY; y < png.height; y++ ) {
			for ( let x = 0; x < png.width; x++ ) {
				const i = ( y * png.width + x ) * 4;

				if ( predicate(
					png.data[i]!,
					png.data[i + 1]!,
					png.data[i + 2]!,
				) ) {
					count++; sumX += x; sumY += y; minY = Math.min( minY, y );
					maxY = Math.max( maxY, y );
				}
			}
		}
		return {
			count,
			centerX: count ? sumX / count : -1,
			centerY: count ? sumY / count : -1,
			minY,
			maxY,
		};
	}

	/**
	 * Number of distinct colours in a coarse sample of the image - a blank or
	 * crashed canvas has almost none.
	 */
	public static ColourVariety( png: PNG ): number {
		const seen = new Set<number>();

		for ( let y = 0; y < png.height; y += 7 ) {
			for ( let x = 0; x < png.width; x += 7 ) {
				const i = ( y * png.width + x ) * 4;
				seen.add(
					( ( png.data[i]! >> 4 ) << 8 )
						| ( ( png.data[i + 1]! >> 4 ) << 4 )
						| ( png.data[i + 2]! >> 4 ),
				);
			}
		}
		return seen.size;
	}

	//#endregion
}

export const test = base.extend<{ game: Game }>( {
	game: async ( { page }, use ) => {
		const game = new Game( page );

		await use( game );

		// Whatever the test was about, the whole session must have been free of
		// browser errors, warnings and failed requests...
		expect(
			game.issues,
			"browser console errors, warnings, page errors or failed requests",
		).toEqual( [] );

		const project = ProjectDirectory();
		const allowed = ( game as unknown as { _allowed: RegExp[]; } )._allowed;
		const bad = [
			...ReadProjectServerLogWarnings( project, allowed ),
			...ReadProjectGameLogWarnings( project, allowed ),
		];

		expect( bad, "project server and game log warnings or errors" )
			.toEqual( [] );
	},
} );

export { expect };
