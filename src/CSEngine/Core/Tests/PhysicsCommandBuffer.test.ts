// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";

import { FVec3 } from "../Source/Engine/Math/Vec3";
import {
	CSPhysicsService,
	FPhysicsSweepHit,
} from "../Source/Engine/Services/PhysicsService";
import { BufferPool } from "../Source/Workers/Common/BufferPool";
import {
	EPhysBodyType,
	EPhysObjectKind,
	EPhysOpType,
	EPhysQueryType,
	EPhysShape,
	EPhysState,
} from "../Source/Workers/Common/CommonEnums";
import {
	PhysicsCommandWriter,
	QUERY_RESULT_STRIDE,
	ReadPhysicsCommands,
} from "../Source/Workers/Protocol/PhysicsCommandBuffer";
import type {
	FGameLogicToPhysicsMessage,
	FPhysicsCommand,
} from "../Source/Workers/Protocol/PhysicsGameLogicProtocol";
import { FakePort } from "./Harness";
import { Answer, SentCommands } from "./SentCommands";

describe( "BufferPool", () => {
	it( "preserves the legacy buffer pool constructor", async () => {
		const api = await import( "../Source/Workers/Common/BufferPool" );
		expect( api.BufferPool ).toBe( api.CSBufferPool );
	} );

	it(
		"hands out a new buffer (at least the minimum, room to grow), then the "
			+ "returned ones big enough",
		() => {
			const pool = new BufferPool( 2, 64 );
			const small = pool.Take( 8 );
			const big = pool.Take( 100 );

			expect( small.byteLength ).toBe( 64 );
			expect( big.byteLength ).toBe( 200 );
			pool.ReturnAll( [small, big] );
			expect( pool.Count ).toBe( 2 );
			expect( pool.Take( 100 ) ).toBe( big );
			expect( pool.Take( 8 ) ).toBe( small );
			expect( pool.Count ).toBe( 0 );
		},
	);

	it(
		"keeps the larger ones when full, and nothing transferred away",
		() => {
			const pool = new BufferPool( 2, 8 );
			const a = new ArrayBuffer( 16 );
			const b = new ArrayBuffer( 32 );

			pool.ReturnAll( [a, b] );
			pool.Return( new ArrayBuffer( 8 ) ); // smaller than both: dropped
			pool.Return( new ArrayBuffer( 0 ) ); // a detached one
			const c = new ArrayBuffer( 64 );

			pool.Return( c ); // the smallest (a) makes room
			expect( pool.Count ).toBe( 2 );
			expect( pool.Take( 60 ) ).toBe( c );
			expect( pool.Take( 30 ) ).toBe( b );
		},
	);
} );

describe( "PhysicsCommandWriter", () => {
	it( "preserves the legacy command writer constructor", async () => {
		const api = await import(
			"../Source/Workers/Protocol/PhysicsCommandBuffer",
		);
		expect( api.PhysicsCommandWriter ).toBe( api.CSPhysicsCommandWriter );
	} );

	const spawn: FPhysicsCommand = {
		operation: EPhysOpType.SpawnBody,
		entityId: 3,
		bodyType: EPhysBodyType.Dynamic,
		shape: { shape: EPhysShape.Sphere, radius: 0.5 },
		transform: [0, 1, 0, 0, 0, 0, 1],
		layer: 1,
		mask: 2,
		objectKind: EPhysObjectKind.Solid,
	};
	const every: FPhysicsCommand[] = [
		spawn,
		{ operation: EPhysOpType.RemoveBody, entityId: 4 },
		{
			operation: EPhysOpType.SetPose,
			entityId: 5,
			transform: [1, 2, 3, 0, 0, 0, 1],
		},
		{
			operation: EPhysOpType.SetKinematicTarget,
			entityId: 6,
			transform: [4, 5, 6, 0, 1, 0, 0],
		},
		{
			operation: EPhysOpType.SetLinearVelocity,
			entityId: 7,
			velocity: [1, 0, -1],
		},
		{
			operation: EPhysOpType.SetAngularVelocity,
			entityId: 7,
			velocity: [0, 2, 0],
		},
		{
			operation: EPhysOpType.ApplyImpulse,
			entityId: 8,
			impulse: [0, 5, 0],
			offset: [0.5, 0, 0],
		},
		{ operation: EPhysOpType.SetAwake, entityId: 8, awake: false },
		{ operation: EPhysOpType.SetAwake, entityId: 8, awake: true },
		{
			operation: EPhysOpType.MoveCharacter,
			entityId: 9,
			velocity: [1, 2, 3],
			layer: 4,
			mask: 5,
		},
		{
			operation: EPhysOpType.MoveCharacter,
			entityId: 9,
			velocity: [0, 0, 0],
			layer: 1,
			mask: 1,
			options: { skinWidth: 0.02, floorProbeDistance: 0.1 },
		},
		{
			operation: EPhysOpType.CharacterIntent,
			entityId: 10,
			wish: [0, 0, 1],
			jump: true,
			noclip: false,
			noclipSpeed: 8,
		},
		{
			operation: EPhysOpType.CharacterIntent,
			entityId: 10,
			wish: [1, 0, 0],
			jump: false,
			noclip: true,
			noclipSpeed: 4,
			velocity: [0, 9, 0],
		},
		{
			operation: EPhysOpType.Query,
			queryId: 1,
			query: {
				type: EPhysQueryType.SweepSphere,
				origin: [0, 1, 0],
				direction: [0, 0, 1],
				maxDistance: 4,
				radius: 0.2,
				layer: 1,
				mask: 2,
			},
		},
		{
			operation: EPhysOpType.Query,
			queryId: 2,
			query: {
				type: EPhysQueryType.SweepSphere,
				origin: [0, 1, 0],
				direction: [0, 0, 1],
				maxDistance: 4,
				radius: 0.2,
				layer: 1,
				mask: 2,
				excludeEntityId: 11,
			},
		},
		{
			operation: EPhysOpType.Query,
			queryId: 3,
			query: {
				type: EPhysQueryType.SweepProjectile,
				entityId: 12,
				position: [1, 1, 1],
				velocity: [0, 0, -40],
				dt: 1 / 60,
				radius: 0.1,
				layer: 8,
				mask: 1,
			},
		},
		{
			operation: EPhysOpType.Query,
			queryId: 4,
			query: { type: EPhysQueryType.AwakeState, entityId: 13 },
		},
		{ operation: EPhysOpType.Sync, token: 77 },
		{ operation: EPhysOpType.RemoveSdfChunk, key: "0:0:0" },
	];

	it(
		"writes every command in its fixed layout and reads them back the "
			+ "same, "
			+ "the rare ones kept in place",
		() => {
			const writer = new PhysicsCommandWriter();

			for ( const command of every ) {
				writer.Write( command );
			}
			expect( writer.Objects ).toEqual(
				[spawn, { operation: EPhysOpType.RemoveSdfChunk, key: "0:0:0" }],
			);
			expect(
				ReadPhysicsCommands(
					writer.Data,
					writer.Length,
					writer.Objects,
				),
			).toEqual( every );
		},
	);

	it(
		"grows when full (what was written stays), and goes on in a fresh "
			+ "buffer once sent; Clear keeps the buffer",
		() => {
			const writer = new PhysicsCommandWriter( new BufferPool( 4, 64 ) );
			const first = writer.Data;

			for ( let i = 0; i < 40; i++ ) {
				writer.SetAwake( i, true );
			}
			expect( writer.Data ).not.toBe( first );
			expect(
				ReadPhysicsCommands( writer.Data, writer.Length, null ),
			).toHaveLength( 40 );
			const sent = writer.Data;

			writer.Detach();
			expect( writer.Empty ).toBe( true );
			expect( writer.Data.buffer ).not.toBe( sent.buffer );

			writer.Sync( 1 );
			writer.Object( spawn );
			const kept = writer.Data;

			writer.Clear();
			expect( writer.Empty ).toBe( true );
			expect( writer.Objects ).toBeNull();
			expect( writer.Data ).toBe( kept );
		},
	);
} );

describe( "PhysicsService - commands and answers in buffers", () => {
	const create = ( remote = false ) => {
		const port = new FakePort();
		const transfers: Transferable[][] = [];
		const service = new CSPhysicsService( {
			postMessage: ( message: unknown, transfer: Transferable[] ) => {
				port.sent.push( message );
				transfers.push( transfer );
			},
		} as unknown as MessagePort, remote );

		return { port, transfers, service };
	};
	const sweep = ( service: CSPhysicsService, into: FPhysicsSweepHit ): void => (
		service.SweepSphereInto(
			into, new FVec3( 0, 1, 0 ), new FVec3( 0, 0, 1 ), 4, 0.2, 1, 2, 9,
		)
	);

	it(
		"a sweep answered into the same object: pending until the answer, "
			+ "then the hit",
		() => {
			const { port, service } = create();
			const hit = new FPhysicsSweepHit();

			sweep( service, hit );
			expect( hit.Pending ).toBe( true );
			service.Flush();
			const [query] = SentCommands( port.sent[0] );

			expect( query ).toMatchObject( {
				operation: EPhysOpType.Query,
				query: {
					type: EPhysQueryType.SweepSphere,
					origin: [0, 0, -1],
					excludeEntityId: 9,
				},
			} );
			const queryId = ( query as { queryId: number; } ).queryId;

			service.HandleMessage( Answer( {
				queryId,
				result: {
					hit: true,
					position: [0, 1, 2],
					point: [0, 1, 2.2],
					normal: [0, 0, -1],
					distance: 2,
					hitEntityId: 5,
				},
			} ) );
			expect( hit.Pending ).toBe( false );
			expect( hit.Hit ).toBe( true );
			expect( hit.Position.ToTuple() ).toEqual( [0, -2, 1] );
			expect( hit.Point.ToTuple() ).toEqual( [0, -2.2, 1] );
			expect( hit.Normal.ToTuple() ).toEqual( [0, 1, 0] );
			expect( hit.Distance ).toBe( 2 );
			expect( hit.HitEntityId ).toBe( 5 );

			// two in flight, the later answered first: each its own
			const first = new FPhysicsSweepHit();
			const second = new FPhysicsSweepHit();

			sweep( service, first );
			sweep( service, second );
			service.HandleMessage( Answer( {
				queryId: queryId + 2, result: { hit: true, distance: 3 },
			} ) );
			expect( [ first.Pending, second.Pending, second.Distance ] )
				.toEqual( [ true, false, 3 ] );
			service.HandleMessage( Answer( {
				queryId: queryId + 1, result: { hit: false },
			} ) );
			expect( [ first.Pending, first.Hit ] ).toEqual( [ false, false ] );
		},
	);

	it(
		"no physics: a sweep misses at once; a world reset ends the sweeps "
			+ "of the old world as misses",
		() => {
			const { service } = create();
			const hit = new FPhysicsSweepHit();

			sweep( service, hit );
			void service.ResetLegacyWorld( { gravity: [0, -10, 0] } );
			expect( hit.Pending ).toBe( false );
			expect( hit.Hit ).toBe( false );

			service.Failed = true;
			sweep( service, hit );
			expect( hit.Pending ).toBe( false );
		},
	);

	it(
		"the buffers go round: commands come back to the writer, answers go "
			+ "back with the next flush (transferred)",
		() => {
			const { port, transfers, service } = create();

			service.SetAwake( 1, true );
			service.Flush();
			const sent = port.sent[0] as FGameLogicToPhysicsMessage;

			expect( sent.recycle ).toBe( true );
			expect( transfers[0] ).toEqual( [sent.commands.buffer] );

			const results = new Float64Array( QUERY_RESULT_STRIDE );

			service.HandleMessage( {
				state: EPhysState.QueryResult,
				count: 0,
				results,
				buffers: [sent.commands.buffer],
			} );
			service.HandleMessage( {
				state: EPhysState.Step, step: 1, bodyCount: 0,
				bodies: new ArrayBuffer( 8 ), characterCount: 0,
				characters: new ArrayBuffer( 8 ), overlaps: null,
				buffers: [new ArrayBuffer( 2048 )],
			} );
			service.Flush();
			const back = port.sent[1] as FGameLogicToPhysicsMessage;

			expect( back.length ).toBe( 0 );
			expect( back.answers ).toEqual( [results.buffer] );
			expect( transfers[1] ).toContain( results.buffer );
			// the writer took one of the buffers that came back
			expect( [sent.commands.buffer.byteLength, 2048] )
				.toContain( back.commands.buffer.byteLength );
		},
	);

	it(
		"physics in another process: the commands are copied, answer buffers "
			+ "stay here",
		() => {
			const { port, service } = create( true );

			service.SetAwake( 1, true );
			service.Flush();
			service.HandleMessage( Answer( { queryId: 1, result: {} } ) );
			service.Flush();
			expect( port.sent ).toHaveLength( 1 );
			expect( ( port.sent[0] as FGameLogicToPhysicsMessage ).commands )
				.toHaveLength( 3 );
		},
	);
} );
