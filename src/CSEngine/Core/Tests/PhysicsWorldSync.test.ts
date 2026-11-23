// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { PhysicsWorldSync } from "../Source/Engine/Services/PhysicsWorldSync";

it( "gates snapshots until both overlapping resets are acknowledged", async () => {
	const sent: number[] = [];
	const sync = new PhysicsWorldSync( ( token ) => { sent.push( token ); } );
	const first = sync.BeginReset();
	const second = sync.BeginReset();

	expect( sync.AwaitingReset ).toBe( true );
	sync.Acknowledge( sent[0]! );
	await first;
	expect( sync.AwaitingReset ).toBe( true );
	sync.Acknowledge( sent[1]! );
	await second;
	expect( sync.AwaitingReset ).toBe( false );
} );
