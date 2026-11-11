// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Bodies, Colliders, MeshSweeps } from "./Physics.mjs";

self.addEventListener( "unhandledrejection", event => {
	self.postMessage( { error: String( event.reason ) } );
} );
const originalError = console.error;
console.error = ( ...args ) => {
	self.postMessage( { phase: `Physics error: ${ args.map( String ).join( " " ) }` } );
	originalError.apply( console, args );
};

// dotnet.js classifies workers with an onmessage property differently and
// can leave its asset-ready promise pending. Keep the property unset.
self.addEventListener( "message", async ( { data } ) => {
	self.postMessage( { phase: `Starting ${ data.kind }` } );
	try {
		const result = data.kind === "colliders" ? await Colliders()
			: data.kind === "mesh-sweeps" ? await MeshSweeps()
			: await Bodies( ...data.args );

		self.postMessage( { result } );
	} catch ( error ) {
		self.postMessage( { error: String( error ) } );
	}
} );
