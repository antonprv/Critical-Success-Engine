import { CreateAirProvider } from "@cse/nav-air";
import { NavigationQuery, type NavigationRequest } from "@cse/navigation";
import { expect, it } from "vitest";

const request: NavigationRequest = {
	ActorId: "flyer", RequestId: 1, GoalRevision: 1,
	WorldSpace: "outside", RegionRevision: 3,
	Start: [0, 0, 0], Goal: [2, 0, 0], AcceptanceRadius: 0,
	Profile: { Id: "flight", Clearance: 0.5 },
};
const roadmap = {
	WorldSpace: "outside", RegionRevision: 3,
	Points: [[0, 0, 2], [2, 0, 2]], Links: [[0, 1]],
} as const;

it( "routes above an obstacle using full segment clearance", async () => {
	const provider = CreateAirProvider( roadmap, ( from, to, profile ) => {
		const crosses = from[0] !== to[0];
		const above = Math.min( from[2], to[2] ) - profile.Clearance >= 1;

		return !crosses || above ? "Clear" : "Blocked";
	} );
	const query = new NavigationQuery();
	await expect( query.Search( provider, request ) ).resolves.toEqual( {
		State: "Ready", Points: [request.Start, ...roadmap.Points, request.Goal],
	} );
	await expect( query.Search( provider, {
		...request, Profile: { ...request.Profile, Clearance: 1.5 },
	} ) ).resolves.toEqual( { State: "Unreachable" } );
} );

it( "distinguishes missing clearance data from blocked airspace", async () => {
	const query = new NavigationQuery();
	const provider = CreateAirProvider( roadmap, () => "WaitingForData" );
	await expect( query.Search( provider, request ) ).resolves.toEqual(
		{ State: "WaitingForData" },
	);
	await expect( query.Search(
		CreateAirProvider( roadmap, () => "Blocked" ),
		{ ...request, RegionRevision: 4 },
	) ).resolves.toEqual( { State: "WaitingForData" } );
} );
