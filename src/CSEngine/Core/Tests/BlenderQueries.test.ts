// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import {
	CSPhysicsService, FPhysicsSweepHit,
} from "../Source/Engine/Services/PhysicsService";
import {
	EPhysOpType, EPhysState,
} from "../Source/Workers/Common/CommonEnums";
import { Answer, SentCommands } from "./SentCommands";

const directions = [
	[1, 0, 0], [-1, 0, 0], [0, 1, 0],
	[0, -1, 0], [0, 0, 1], [0, 0, -1],
] as const;
const native = ( v: readonly number[] ): number[] => (
	[v[0]!, v[2] === 0 ? 0 : -v[2]!, v[1]!]
);
const legacy = ( v: readonly number[] ): number[] => (
	[v[0]!, v[2]!, v[1] === 0 ? 0 : -v[1]!]
);
const create = () => {
	const sent: unknown[] = [];
	const service = new CSPhysicsService( {
		postMessage: ( message: unknown ) => sent.push( message ),
	} as unknown as MessagePort );

	return { service, commands: () => sent.flatMap( SentCommands ) };
};

describe( "Blender physics queries", () => {
	it( "ignores old-world replies after reusing the sweep", async () => {
		const { service, commands } = create();
		const hit = new FPhysicsSweepHit();
		const sweep = (): number => {
			service.SweepSphereInto(
				hit, new FVec3(), new FVec3( 1, 0, 0 ), 5, 1, 1, 1,
			);
			service.Flush();
			const command = commands().at( -1 );

			if ( command?.operation !== EPhysOpType.Query ) {
				throw new Error( "Expected query" );
			}
			return command.queryId;
		};
		const oldId = sweep();
		const reset = service.ResetLegacyWorld( { gravity: [0, -9.8, 0] } );
		const sync = commands().at( -1 );

		expect( hit.Pending ).toBe( false );
		expect( hit.Hit ).toBe( false );
		if ( sync?.operation !== EPhysOpType.Sync ) {
			throw new Error( "Expected reset sync" );
		}
		service.HandleMessage( {
			state: EPhysState.SyncAck, token: sync.token,
		} );
		await reset;
		const newId = sweep();

		expect( newId ).toBeGreaterThan( oldId );
		service.HandleMessage( Answer( {
			queryId: oldId, result: { hit: true, hitEntityId: 31 },
		} ) );
		expect( hit.Pending ).toBe( true );
		expect( hit.Hit ).toBe( false );
		service.HandleMessage( Answer( {
			queryId: newId, result: { hit: true, hitEntityId: 42 },
		} ) );
		expect( hit.Pending ).toBe( false );
		expect( hit.HitEntityId ).toBe( 42 );
	} );

	it( "converts task sweep inputs and all signed normal axes", async () => {
		const { service, commands } = create();

		for ( const d of directions ) {
			const sphere = service.SweepSphere(
				new FVec3( 2, 3, 5 ), new FVec3( ...d ), 9, 0.3, 2, 4, 8,
			);
			const projectile = service.SweepProjectile(
				6, new FVec3( 2, 3, 5 ), new FVec3( ...d ), 0.5, 0.3, 2, 4,
			);
			service.Flush();
			const pair = commands().slice( -2 );
			expect( pair[0] ).toMatchObject( { query: {
				origin: [2, 5, -3], direction: legacy( d ),
				maxDistance: 9, radius: 0.3, excludeEntityId: 8,
			} } );
			expect( pair[1] ).toMatchObject( { query: {
				position: [2, 5, -3], velocity: legacy( d ), dt: 0.5,
			} } );
			for ( const command of pair.reverse() ) {
				if ( command!.operation !== EPhysOpType.Query ) {
					throw new Error( "Expected query" );
				}
				const answer = Answer( { queryId: command.queryId, result: {
					hit: true, position: [7, 11, 13], point: [17, 19, 23],
					normal: d, distance: 4, hitEntityId: 10,
				} } );

				if ( answer.state !== EPhysState.QueryResult ) {
					throw new Error( "Expected answer" );
				}
				const copy = answer.results.slice();

				service.HandleMessage( answer );
				expect( answer.results ).toEqual( copy );
			}
			const expected = {
				hit: true, position: [7, -13, 11], point: [17, -23, 19],
				normal: native( d ), hitEntityId: 10,
			};

			await expect( sphere ).resolves
				.toEqual( { ...expected, distance: 4 } );
			await expect( projectile ).resolves.toEqual( expected );
		}
	} );

	it(
		"keeps native and legacy reusable hits isolated in reversed replies",
		() => {
			const { service, commands } = create();
			const hits = directions.map( () => [
				new FPhysicsSweepHit(), new FPhysicsSweepHit( "legacy" ),
			] );

			expect( hits[0]![0]!.Normal.ToTuple() ).toEqual( [0, 0, 1] );
			expect( hits[0]![1]!.Normal.ToTuple() ).toEqual( [0, 1, 0] );
			for ( const [i, pair] of hits.entries() ) {
				for ( const hit of pair ) {
					service.SweepSphereInto(
						hit, new FVec3( 2, 3, 5 ), new FVec3( ...directions[i]! ),
						9, 0.3, 2, 4,
					);
				}
			}
			service.Flush();
			const queries = commands();

			for ( let i = queries.length - 1; i >= 0; i-- ) {
				const command = queries[i]!;
				const hit = hits[Math.floor( i / 2 )]![i % 2]!;
				const d = directions[Math.floor( i / 2 )]!;
				const old = hit.Basis === "legacy";
				const position = hit.Position;
				const normal = hit.Normal;

				expect( command ).toMatchObject( { query: {
					origin: old ? [2, 3, 5] : [2, 5, -3],
					direction: old ? [...d] : legacy( d ),
				} } );
				if ( command.operation !== EPhysOpType.Query ) {
					throw new Error( "Expected query" );
				}
				service.HandleMessage(
					Answer( { queryId: command.queryId, result: {
						hit: false, position: [7, 11, 13], point: [17, 19, 23],
						normal: d, distance: 9, hitEntityId: 0,
					} } ),
				);
				expect( hit.Pending ).toBe( false );
				expect( hit.Hit ).toBe( false );
				expect( hit.Position ).toBe( position );
				expect( hit.Normal ).toBe( normal );
				expect( hit.Position.ToTuple() )
					.toEqual( old ? [7, 11, 13] : [7, -13, 11] );
				expect( hit.Point.ToTuple() )
					.toEqual( old ? [17, 19, 23] : [17, -23, 19] );
				expect( hit.Normal.ToTuple() )
					.toEqual( old ? [...d] : native( d ) );
			}
		},
	);

	it( "preserves version-1 projectile callers explicitly", async () => {
		const { service, commands } = create();
		const task = service.SweepLegacyProjectile(
			6, new FVec3( 2, 3, 5 ), new FVec3( 7, 11, 13 ), 0.5, 0.3, 2, 4,
		);
		service.Flush();
		const command = commands()[0]!;

		expect( command ).toMatchObject( { query: {
			position: [2, 3, 5], velocity: [7, 11, 13],
		} } );
		if ( command.operation !== EPhysOpType.Query ) {
			throw new Error( "Expected query" );
		}
		service.HandleMessage( Answer( { queryId: command.queryId, result: {
			hit: false, position: [17, 19, 23],
		} } ) );
		await expect( task ).resolves
			.toMatchObject( { position: [17, 19, 23] } );
	} );
} );
