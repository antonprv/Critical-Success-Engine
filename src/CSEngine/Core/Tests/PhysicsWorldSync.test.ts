// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { CSPhysicsWorldSync } from "../Source/Engine/Services/PhysicsWorldSync";
import * as SyncApi from "../Source/Engine/Services/PhysicsWorldSync";
import * as ClockApi from "../Source/Engine/Core/PhysicsStepClock";
import * as QueriesApi from "../Source/Engine/Services/PhysicsPendingQueries";
import * as PhysicsApi from "../Source/Engine/Services/PhysicsService";
import * as HitApi from "../Source/Engine/Services/PhysicsQueryAnswers";

it( "keeps the physics service and sweep result constructor exports", () => {
	expect( PhysicsApi.PhysicsService ).toBe( PhysicsApi.CSPhysicsService );
	expect( PhysicsApi.SweepHit ).toBe( PhysicsApi.FPhysicsSweepHit );
	expect( HitApi.SweepHit ).toBe( PhysicsApi.FPhysicsSweepHit );
} );

it( "retains the physics pending query constructor", () => {
	expect( QueriesApi.PhysicsPendingQueries ).toBe(
		QueriesApi.CSPhysicsPendingQueries,
	);
} );

it( "retains the physics clock and world sync constructors", () => {
	expect( SyncApi.PhysicsWorldSync ).toBe( SyncApi.CSPhysicsWorldSync );
	expect( ClockApi.PhysicsStepClock ).toBe( ClockApi.CSPhysicsStepClock );
} );

it( "gates snapshots until both resets are acknowledged", async () => {
	const sent: number[] = [];
	const sync = new CSPhysicsWorldSync( ( token ) => sent.push( token ) );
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
