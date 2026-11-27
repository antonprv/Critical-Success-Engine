export interface FArrivalSweep {
	readonly vertices: readonly number[];
	readonly origin: readonly [number, number, number];
	readonly direction: readonly [number, number, number];
	readonly distance: number;
	readonly radius: number;
}

/** Test a static mesh in a separate browser physics world. */
export async function IsArrivalClear(
	sweep: FArrivalSweep, signal?: AbortSignal,
): Promise<boolean> {
	signal?.throwIfAborted();
	const worker = new Worker(
		new URL( "./ArrivalClearanceWorker.ts", import.meta.url ),
		{ type: "module" },
	);
	// The synchronous promise executor assigns this before starting the query.
	let abort!: () => void;
	let timeout: ReturnType<typeof setTimeout> | undefined;

	try {
		return await new Promise<boolean>( ( resolve, reject ) => {
			abort = () => reject( signal?.reason );
			timeout = setTimeout( () => {
				reject( new Error( "Arrival physics query timed out" ) );
			}, 30_000 );
			signal?.addEventListener( "abort", abort, { once: true } );
			worker.addEventListener( "error", event => {
				reject( new Error( event.message || "Arrival worker failed" ) );
			} );
			worker.addEventListener( "messageerror", () => {
				reject( new Error( "Unreadable arrival worker response" ) );
			} );
			worker.addEventListener( "message", ( { data } ) => {
				if ( typeof data?.clear === "boolean" ) {
					resolve( data.clear );
				}
				else {
					reject(
						new Error( data?.error ?? "Invalid arrival response" ),
					);
				}
			} );
			worker.postMessage( { type: "arrival-sweep", sweep } );
		} );
	} finally {
		clearTimeout( timeout );
		signal?.removeEventListener( "abort", abort );
		worker.terminate();
	}
}

/** @deprecated Use FArrivalSweep. */
export type { FArrivalSweep as ArrivalSweep };
