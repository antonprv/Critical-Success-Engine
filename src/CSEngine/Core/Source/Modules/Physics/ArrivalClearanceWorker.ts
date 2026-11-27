import { CSPhysicsWasmLoader } from "../../Workers/Physics/PhysicsWasmLoader";
import type { FArrivalSweep } from "./ArrivalClearance";

// The .NET loader distinguishes a runtime worker by its onmessage property.
self.addEventListener( "message", async ( event: MessageEvent ) => {
	if ( event.data?.type !== "arrival-sweep" ) {
		return;
	}
	const { vertices, origin, direction, distance, radius } =
		event.data.sweep as FArrivalSweep;

	try {
		const physics = await new CSPhysicsWasmLoader().Load();

		if ( !physics.CreateWorldZUp ) {
			throw new Error( "Z-up physics unavailable" );
		}
		physics.CreateWorldZUp( 0, 0, 0, 8, 1, false, 0.8, 2 );
		let clear: boolean;

		try {
			if ( vertices.length ) {
				const shape = physics.AddTriangleMeshShape( [...vertices], 1, 1, 1 );
				physics.AddStaticBody( shape, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 0 );
			}
			physics.SweepSphereCast( ...origin, ...direction, distance, radius, 1, 1, 0 );
			clear = physics.QueryResult()[0] !== 1;
		} finally {
			physics.DestroyWorld();
		}
		self.postMessage( { clear } );
	} catch ( error ) {
		self.postMessage( { error: String( error ) } );
	}
} );
