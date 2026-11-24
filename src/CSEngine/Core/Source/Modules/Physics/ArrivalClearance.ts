export interface ArrivalSweep {
	readonly vertices: readonly number[];
	readonly origin: readonly [number, number, number];
	readonly direction: readonly [number, number, number];
	readonly distance: number;
	readonly radius: number;
}

/** Test a static mesh in a separate browser physics world. */
export async function IsArrivalClear(
	sweep: ArrivalSweep, signal?: AbortSignal,
): Promise<boolean> {
	signal?.throwIfAborted();
	const worker = new Worker(
		new URL( "./ArrivalClearanceWorker.ts", import.meta.url ),
		{ type: "module" },
	);
	const result = Promise.withResolvers<boolean>();
	const abort = () => result.reject( signal?.reason );
	const timeout = setTimeout( () => {
		result.reject( new Error( "Arrival physics query timed out" ) );
	}, 30_000 );

	try {
		signal?.addEventListener( "abort", abort, { once: true } );
		worker.addEventListener( "error", event => {
			result.reject( new Error( event.message || "Arrival worker failed" ) );
		} );
		worker.addEventListener( "messageerror", () => {
			result.reject( new Error( "Unreadable arrival worker response" ) );
		} );
		worker.addEventListener( "message", ( { data } ) => {
			if ( typeof data?.clear === "boolean" ) result.resolve( data.clear );
			else result.reject( new Error( data?.error ?? "Invalid arrival response" ) );
		} );
		worker.postMessage( { type: "arrival-sweep", sweep } );
		return await result.promise;
	} finally {
		clearTimeout( timeout );
		signal?.removeEventListener( "abort", abort );
		worker.terminate();
	}
}
