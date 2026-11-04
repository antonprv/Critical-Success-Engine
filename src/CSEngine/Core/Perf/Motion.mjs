// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Alternating real keyboard input; always release the current key, including on a failed read or closed page. */
export async function Strafe( page, milliseconds, now = () => performance.now() ) {
	if ( !Number.isFinite( milliseconds ) || milliseconds < 0 ) {
		throw new RangeError( "Motion duration must be finite and nonnegative" );
	}
	const until = now() + milliseconds;
	let key = "KeyA";
	let left = milliseconds;
	while ( left > 0 ) {
		try {
			await page.keyboard.down( key );
			await page.waitForTimeout( Math.min( 500, left ) );
		}
		finally {
			await page.keyboard.up( key );
		}
		key = key === "KeyA" ? "KeyD" : "KeyA";
		left = until - now();
	}
}
