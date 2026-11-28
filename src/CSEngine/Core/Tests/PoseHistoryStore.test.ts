// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { CSPoseHistoryStore } from "../Source/Engine/Core/PoseHistoryStore";
import { CSTransformStore } from "../Source/Engine/Core/TransformStore";
import { Transform } from "../Source/Engine/Core/Transform";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import { FQuat } from "../Source/Engine/Math/Quat";

function Put(
	store: CSPoseHistoryStore, slot: number, step: number, x: number,
): void {
	store.Remember( slot, step, x, 2, 3, 0, 0, 0, 1 );
}

function Read( store: CSPoseHistoryStore, slot: number, at: number ): number[] {
	const out = new Float64Array( 9 ).fill( -99 );

	expect( store.WriteInterpolated( slot, at, out, 1 ) ).toBe( true );
	expect( [ out[0], out[8] ] ).toEqual( [ -99, -99 ] );
	return [ ...out.slice( 1, 8 ) ];
}

describe( "dense physics pose histories", () => {
	it( "allocates lazily, and empty histories leave the output alone", () => {
		const store = new CSPoseHistoryStore();

		expect( store.Capacity ).toBe( 0 );
		const slot = store.Take();
		const out = new Float64Array( 7 ).fill( 42 );

		expect( store.LastStep( slot ) ).toBe( -1 );
		expect( store.WriteInterpolated( slot, 0, out, 0 ) ).toBe( false );
		expect( [ ...out ] ).toEqual( Array( 7 ).fill( 42 ) );
		expect( store.Clone( slot ).LastStep( 0 ) ).toBe( -1 );
	} );

	it( "growth and shifting a full history preserve its neighbours", () => {
		const store = new CSPoseHistoryStore();
		const slots = Array.from( { length: 5 }, () => {
			const slot = store.Take();

			Put( store, slot, 1, slot * 100 );
			return slot;
		} );

		for ( let step = 2; step <= 6; step++ ) {
			Put( store, 0, step, step );
		}
		expect( store.Capacity ).toBe( 8 );
		expect( Read( store, 0, -100 )[0] ).toBe( 3 );
		expect( Read( store, 0, 4.5 ) )
			.toEqual( [ 4.5, 2, 3, 0, 0, 0, 1 ] );
		expect( Read( store, 0, 100 )[0] ).toBe( 6 );
		// replacing the newest must not drop the oldest a second time
		Put( store, 0, 6, 60 );
		expect( Read( store, 0, 6 )[0] ).toBe( 60 );
		expect( Read( store, 0, 5.5 )[0] ).toBe( 32.5 );
		expect( Read( store, 0, 3 )[0] ).toBe( 3 );
		for ( const slot of slots.slice( 1 ) ) {
			expect( Read( store, slot, 100 )[0] ).toBe( slot * 100 );
		}
	} );

	it( "a clone survives clearing and reusing its original slot", () => {
		const store = new CSPoseHistoryStore();

		Put( store, store.Take(), 1, -100 );
		const slot = store.Take();

		Put( store, slot, 1, 10 );
		Put( store, slot, 2, 20 );
		const own = store.Clone( slot );

		store.Release( slot );
		expect( store.Take() ).toBe( slot );
		expect( store.LastStep( slot ) ).toBe( -1 );
		Put( store, slot, 100, 500 );
		expect( Read( own, 0, 1.5 )[0] ).toBe( 15 );
		expect( Read( store, slot, 1.5 )[0] ).toBe( 500 );
	} );

	it( "only physical transforms take slots; release detaches them", () => {
		const store = new CSTransformStore();
		const transforms = Array.from(
			{ length: 100 }, () => new Transform( store ),
		);
		const body = transforms[99]!;
		const rotation = FQuat.Identity();
		const out = new Float64Array( 7 );

		expect( store.History.Capacity ).toBe( 0 );
		body.PushPhysicsPose( new FVec3( 10, 0, 0 ), rotation, 1 );
		body.PushPhysicsPose( new FVec3( 12, 0, 0 ), rotation, 2 );
		expect( store.History.Capacity ).toBe( 1 );
		// growing the entity arrays preserves the link to a compact history
		for ( let i = 0; i < 100; i++ ) {
			new Transform( store );
		}
		store.History.WriteInterpolated(
			store.HistorySlots[body.Slot]!, 1.5, out, 0,
		);
		expect( out[0] ).toBe( 11 );
		body.Release();
		body.Release();
		const next = new Transform( store );

		next.PushPhysicsPose( new FVec3( 100, 0, 0 ), rotation, 1 );
		next.PushPhysicsPose( new FVec3( 200, 0, 0 ), rotation, 2 );
		expect( store.History.Capacity ).toBe( 1 );
		body.WriteInterpolated( 1.5, out, 0 );
		expect( out[0] ).toBe( 11 );
		next.WriteInterpolated( 1.5, out, 0 );
		expect( out[0] ).toBe( 150 );
		// a retained static transform gets its own history after destruction
		const retained = transforms[0]!;

		retained.Release();
		retained.PushPhysicsPose( new FVec3( 7, 0, 0 ), rotation, 1 );
		retained.WriteInterpolated( 1, out, 0 );
		expect( out[0] ).toBe( 7 );
		expect( store.History.Capacity ).toBe( 1 );
	} );
} );
