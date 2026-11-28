import { NavigationQuery, type NavigationRequest, type NavigationResult } from
	"@cse/navigation";
import { expect, it } from "vitest";

const request: NavigationRequest = {
	ActorId: "npc", RequestId: 1, GoalRevision: 1,
	WorldSpace: "outside", RegionRevision: 3,
	Start: [0, 0, 0], Goal: [1, 2, 3], AcceptanceRadius: 0.1,
	Profile: { Id: "flight", Clearance: 0.5 },
};

it( "discards an obsolete result and preserves waiting for data", async () => {
	const query = new NavigationQuery();
	let complete!: ( result: NavigationResult ) => void;
	let oldSignal!: AbortSignal;
	const old = query.Search( ( _, signal ) => {
		oldSignal = signal;
		return new Promise( ( resolve ) => {
			complete = resolve;
		} );
	}, request );
	const next = query.Search(
		() => ( { State: "WaitingForData" } ),
		{ ...request, RequestId: 2, GoalRevision: 2 },
	);

	expect( oldSignal.aborted ).toBe( true );
	complete( { State: "Ready", Points: [request.Goal] } );
	await expect( old ).resolves.toEqual( { State: "Cancelled" } );
	await expect( next ).resolves.toEqual( { State: "WaitingForData" } );
} );

it( "cancels retired queries and surfaces provider errors", async () => {
	const query = new NavigationQuery();
	const pending = query.Search( async ( _, signal ) => {
		await Promise.resolve();
		signal.throwIfAborted();

		return { State: "Unreachable" };
	}, request );
	query.Cancel();
	await expect( pending ).resolves.toEqual( { State: "Cancelled" } );
	const failed = query.Search( () => {
		throw new Error( "failure" );
	}, request );
	await expect( failed ).rejects.toThrow( "failure" );
} );

it( "preserves the legacy navigation query constructor", async () => {
	const api = await import( "@cse/navigation" );
	expect( api.NavigationQuery ).toBe( api.CSNavigationQuery );
} );
