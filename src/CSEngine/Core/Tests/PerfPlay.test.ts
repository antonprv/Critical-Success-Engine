// @vitest-environment jsdom
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, describe, expect, it, vi } from "vitest";
import { OverlayState, Play } from "../Perf/Play.mjs";

const Ready = {
	readinessVersion: 1, sceneId: "level", loading: false, playing: true,
};

interface Step {
	host?: boolean;
	loader?: boolean;
	menu?: boolean;
	button?: boolean;
	worker?: boolean;
	info?: Record<string, unknown>;
	afterInfo?: () => void;
	clickFails?: boolean;
}

/** The loader, menu and worker change independently, as at a real boot. */
function Harness( steps: Step[] ) {
	let at = -1;
	let now = 0;
	const take = vi.fn();
	const clicks = vi.fn();
	const active = (): Step => steps[Math.min( at, steps.length - 1 )]!;
	const draw = () => {
		const step = active();

		document.body.innerHTML = step.host === false ? "" : `
			<div class="cse-ui-host">
				<div data-ui="EngineLoading"
					${ step.loader ? "" : "inert" }></div>
				<div data-ui="EnginePauseMenu"
					${ step.menu ? "" : "inert" }></div>
			</div>`;
	};
	const read = async ( callback: () => unknown, thread: string ) => {
		vi.stubGlobal( "__csePerf", {
			Thread: thread,
			Take: take,
			Info: () => {
				const info = active().info ?? Ready;

				active().afterInfo?.();
				return info;
			},
		} );
		return callback();
	};
	const page = {
		waitForTimeout: vi.fn( async ( milliseconds: number ) => {
			now += milliseconds;
			at++;
			draw();
		} ),
		evaluate: async ( callback: () => unknown ) => callback(),
		getByRole: () => ( {
			isVisible: async () => active().button === true,
			click: async () => {
				clicks();
				if ( active().clickFails ) {
					throw new Error( "menu changed during click" );
				}
			},
		} ),
		workers: () => active().worker === false ? [] : [
			{ evaluate: async () => {
				throw new Error( "worker retired" );
			} },
			{
				evaluate: ( callback: () => unknown ) => read(
					callback,
					"Render",
				),
			},
			{
				evaluate: ( callback: () => unknown ) => read(
					callback,
					"GameLogic",
				),
			},
		],
	};

	vi.spyOn( Date, "now" ).mockImplementation( () => now );
	return { page, clicks, take };
}

afterEach( () => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
} );

describe( "performance gameplay readiness", () => {
	it(
		"waits through bootstrap, the loader/menu gap and the capture "
			+ "acknowledgement",
		async () => {
			const { page, clicks, take } = Harness( [
				{ host: false },
				{ worker: false },
				{ info: { ...Ready, sceneId: null, playing: false } },
				{
					loader: true,
					info: { ...Ready, loading: true, playing: false },
				},
				{ info: { ...Ready, playing: false } },
				{ menu: true, button: true },
				{ info: { ...Ready, playing: false } },
				{ info: { ...Ready, sceneId: "previous" } },
				{},
			] );

			await Play( page, "level" );
			expect( page.waitForTimeout ).toHaveBeenCalledTimes( 9 );
			expect( clicks ).toHaveBeenCalledOnce();
			// Readiness never drains samples or adds a stable-frame warm-up.
			expect( take ).not.toHaveBeenCalled();
			expect( page.waitForTimeout.mock.calls.flat() ).toEqual(
				Array<number>( 9 ).fill( 500 ),
			);
		},
	);

	it(
		"rechecks the whole overlay state after awaiting the worker",
		async () => {
			const show = ( id: string ) => {
				document.querySelector( `[data-ui="${ id }"]` )!
					.removeAttribute( "inert" );
			};
			const { page } = Harness( [
				{ afterInfo: () => show( "EngineLoading" ) },
				{ afterInfo: () => show( "EnginePauseMenu" ) },
				{},
			] );

			await Play( page, "level" );
			expect( page.waitForTimeout ).toHaveBeenCalledTimes( 3 );
		},
	);

	it(
		"accepts an already playing free-cursor scene without requiring a new "
			+ "loader or click",
		async () => {
			const { page, clicks } = Harness( [ {} ] );

			await Play( page, "level" );
			expect( clicks ).not.toHaveBeenCalled();
			expect( page.waitForTimeout ).toHaveBeenCalledOnce();
		},
	);

	it(
		"retries a disappearing Play button and still waits for input capture",
		async () => {
			const { page, clicks } = Harness( [
				{ menu: true, button: true, clickFails: true },
				{ info: { ...Ready, playing: false } },
				{ menu: true, button: true },
				{},
			] );

			await Play( page, "level" );
			expect( clicks ).toHaveBeenCalledTimes( 2 );
			expect( page.waitForTimeout ).toHaveBeenCalledTimes( 4 );
		},
	);

	it.each( [
		{},
		{ ...Ready, readinessVersion: 0 },
		{ ...Ready, loading: 0 },
		{ ...Ready, playing: 0 },
		{ ...Ready, sceneId: 7 },
	] )( "rejects an old or incompatible served build: %j", async ( info ) => {
		const { page } = Harness( [ { info } ] );

		await expect( Play( page, "level" ) ).rejects.toThrow(
			"rebuild the served site",
		);
	} );

	it(
		"does not turn a runtime failure into a readiness timeout",
		async () => {
			const { page } = Harness( [ {} ] );

			await expect( Play( page, "level", () => {
				throw new Error( "runtime failed" );
			} ) ).rejects.toThrow( "runtime failed" );
		},
	);

	it( "times out when only preview frames are available", async () => {
		const { page } = Harness( [ { info: { ...Ready, playing: false } } ] );

		await expect( Play( page, "level", undefined, 1500 ) )
			.rejects.toThrow( "readiness timed out" );
		expect( page.waitForTimeout ).toHaveBeenCalledTimes( 3 );
	} );

	it(
		"reads active document overlays and ignores their retained inert nodes",
		() => {
			document.body.innerHTML = "";
			expect( OverlayState() ).toEqual( {
				host: false, loading: false, menu: false,
			} );
			document.body.innerHTML = `<div class="cse-ui-host">
			<div data-ui="EngineLoading" inert></div>
			<div data-ui="EnginePauseMenu" inert></div>
		</div>`;
			expect( OverlayState() ).toEqual( {
				host: true, loading: false, menu: false,
			} );
		},
	);
} );
