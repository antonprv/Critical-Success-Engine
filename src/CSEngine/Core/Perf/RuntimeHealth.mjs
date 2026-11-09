// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Runtime errors invalidate throughput, even when another worker still draws. */
export function ObserveRuntime( page ) {
	const issues = [];
	const errors = [];
	const record = ( level, text ) => {
		if ( level !== "error" && level !== "warning" ) {
			return;
		}
		const message = text.slice( 0, 2000 );
		if ( issues.length < 20 ) {
			issues.push( message );
		}
		// A warning storm must not hide a later worker failure.
		if ( level === "error" && errors.length < 20 ) {
			errors.push( message );
		}
	};
	const onError = ( error ) => record( "error", error.message );
	const onConsole = ( message ) => record( message.type(), message.text() );

	page.on( "pageerror", onError );
	page.on( "console", onConsole );
	return {
		Issues: issues,
		Assert() {
			if ( errors.length > 0 ) {
				throw Object.assign( new Error( `Runtime errors invalidate measurement: ${ errors[0] }` ), {
					runtimeIssues: issues.slice(), runtimeErrors: errors.slice(),
				} );
			}
		},
		Dispose() {
			page.off( "pageerror", onError );
			page.off( "console", onConsole );
		},
	};
}

/** Keep the previous baseline intact if any requested scenario failed. */
export function CanUpdateBaseline( rows ) {
	return rows.length > 0 && rows.every( ( row ) => !row.error );
}
