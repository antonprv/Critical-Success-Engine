// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** One DOM turn: a loader or menu cannot appear between separate reads. */
export function OverlayState() {
	const active = ( id ) => document.querySelector( `.cse-ui-host [data-ui="${ id }"]:not([inert])` ) !== null;
	return {
		host: document.querySelector( ".cse-ui-host" ) !== null,
		loading: active( "EngineLoading" ),
		menu: active( "EnginePauseMenu" ),
	};
}

/** Read the worker that owns scene loading and the UI's capture acknowledgement. */
async function Gameplay( page ) {
	for ( const worker of page.workers() ) {
		const info = await worker.evaluate( () => {
			const probe = globalThis.__csePerf;
			if ( probe?.Thread !== "GameLogic" ) {
				return null;
			}
			return typeof probe.Info === "function" ? probe.Info() ?? {} : {};
		} ).catch( () => null );
		if ( info === null ) {
			continue;
		}
		if ( info.readinessVersion !== 1 || typeof info.loading !== "boolean"
			|| typeof info.playing !== "boolean"
			|| !( info.sceneId === null || typeof info.sceneId === "string" ) ) {
			throw new Error( "The GameLogic perf probe has no supported gameplay readiness marker; rebuild the served site" );
		}
		return info;
	}
	return null;
}

/**
 * Click Play/Resume where needed, then wait for this scene to be loaded and
 * have input. DOM absence alone can be the gap before loading or the start
 * menu appears. This adds no warm-up or stable-frame delay to the measurement.
 */
export async function Play( page, sceneId, assertRuntime = () => undefined, timeoutMs = 120_000 ) {
	const play = page.getByRole( "button", { name: /^(Play|Resume)$/ } );
	const deadline = Date.now() + timeoutMs;
	while ( Date.now() < deadline ) {
		await page.waitForTimeout( 500 );
		assertRuntime();
		const before = await page.evaluate( OverlayState );
		if ( !before.host || before.loading ) {
			continue;
		}
		if ( await play.isVisible() ) {
			await play.click( { timeout: 2_000 } ).catch( () => undefined );
			continue;
		}
		const info = await Gameplay( page );
		if ( info === null || info.sceneId !== sceneId || info.loading || !info.playing ) {
			continue;
		}
		const overlay = await page.evaluate( OverlayState );
		assertRuntime();
		if ( overlay.host && !overlay.loading && !overlay.menu ) {
			return;
		}
	}
	throw new Error( "The game did not start: scene loading, input capture or menu readiness timed out" );
}
