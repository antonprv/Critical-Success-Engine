// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CsScene } from "@cse/render";
import { describe, expect, it, vi } from "vitest";
import {
	CreateAabb, EditList, GroundPlane, SdfClient, SdfField, SdfMeshChunks,
	ESdfShape, SdfWorkerHost, type SdfChunk, type SdfToRender,
	type ToSdfWorker,
} from "../Source/Index";
import { CsSdfRenderReceiver } from "../Source/Csr/CsSdfRenderReceiver";
import { FakeWorker } from "./FakeWorker";

const Sphere = { Shape: ESdfShape.Sphere };
const Empty: SdfChunk = {
	Key: "empty", Coord: [ 0, 0, 0 ], Version: 2,
	Mesh: {
		Positions: new Float32Array(), Normals: new Float32Array(),
		Ao: new Float32Array(), MaterialIds: new Uint16Array(),
		MaterialIdsB: new Uint16Array(), MaterialMix: new Uint8Array(),
		Indices: new Uint16Array(),
	},
};

describe( "impact handoff", () => {
	it( "holds a visual across disable/reuse and ignores stale acknowledgments",
		() => {
			const sent: ToSdfWorker[] = [];
			const client = new SdfClient( ( m ) => sent.push( m ) );

			client.Load( null );
			const blob = client.AddDynamic( Sphere );
			const edit = client.Splat( { Position: [ 0, 0, 0 ], Radius: 0.3 } );

			expect( client.HoldImpact( 999, edit ) ).toBe( false );
			expect( client.HoldImpact( blob.Id, edit ) ).toBe( true );
			expect( client.HoldImpact( blob.Id, edit ) ).toBe( false );
			client.Tick( [ 0, 0, 0 ] );
			const tick = sent.at( -1 ) as Extract<
				ToSdfWorker,
				{ Type: "tick"; }
			>;
			const impact = tick.Impacts![0]!;
			const flying = client.AddDynamic( Sphere );

			client.Handle( { Type: "impact", Epoch: 0, Token: impact.Token } );
			client.Handle( { Type: "impact", Epoch: 1, Token: 999 } );
			expect( client.Dynamic.Count ).toBe( 2 );
			client.Handle( { Type: "impact", Epoch: 1, Token: impact.Token } );
			expect( client.Dynamic.Edits ).toEqual( [ flying ] );
			client.Tick( [ 0, 0, 0 ] );
			expect( sent.at( -1 ) ).not.toHaveProperty( "Impacts" );
			client.HoldImpact( flying.Id, edit );
			client.Load( null );
			const next = client.AddDynamic( Sphere );

			client.Handle( { Type: "impact", Epoch: 1, Token: impact.Token } );
			expect( client.Dynamic.Edits ).toEqual( [ next ] );
		} );

	it(
		"evicts only the oldest waiting visual at capacity and cancels its "
			+ "request",
		() => {
			const sent: ToSdfWorker[] = [];
			const client = new SdfClient( ( m ) => sent.push( m ) );
			const edit = client.Add( Sphere );
			const first = client.AddDynamic( Sphere );

			client.HoldImpact( first.Id, edit );
			for ( let i = 1; i < 16; i++ ) {
				client.AddDynamic( Sphere );
			}
			client.AddDynamic( Sphere );
			expect( client.Dynamic.Count ).toBe( 16 );
			expect( client.Dynamic.Get( first.Id ) ).toBeUndefined();
			client.Tick( [ 0, 0, 0 ] );
			expect( sent.at( -1 ) ).not.toHaveProperty( "Impacts" );
			expect( () => client.AddDynamic( Sphere ) ).toThrow( RangeError );
			const last = client.Dynamic.Edits.at( -1 )!;

			client.HoldImpact( last.Id, edit );
			client.Tick( [ 0, 0, 0 ] );
			expect( client.RemoveDynamic( last.Id ) ).toBe( true );
			expect( client.RemoveDynamic( 999 ) ).toBe( false );
		},
	);

	it(
		"waits for every applied revision, including empty chunks and LOD "
			+ "removals",
		() => {
			const ack = vi.fn();
			const receiver = new CsSdfRenderReceiver( new CsScene(), {
				OnImpact: ack,
			} );

			receiver.Handle( { Type: "begin", Epoch: 1, Settings: null } );
			receiver.Handle( { Type: "impact", Epoch: 1, Token: 1, Version: 2,
				Keys: [ "empty", "retained" ] } );
			receiver.Handle( { Type: "chunks", Epoch: 1,
				Built: [ { ...Empty, Version: 1 } ], Removed: [] } );
			expect( ack ).not.toHaveBeenCalled();
			receiver.Handle( { Type: "chunks", Epoch: 1,
				Built: [ Empty ], Removed: [] } );
			expect( ack ).not.toHaveBeenCalled();
			receiver.Handle( { Type: "chunks", Epoch: 1,
				Built: [], Removed: [ "retained" ] } );
			expect( ack ).toHaveBeenLastCalledWith( {
				Type: "impact", Epoch: 1, Token: 1,
			} );
			receiver.Handle( { Type: "impact", Epoch: 1, Token: 2, Version: 2,
				Keys: [ "empty" ] } );
			expect( ack ).toHaveBeenCalledTimes( 2 );
			for ( let i = 0; i < 17; i++ ) {
				receiver.Handle( { Type: "impact", Epoch: 1, Token: i + 3,
					Version: 2, Keys: [ "next" ] } );
			}
			receiver.Handle( { Type: "chunks", Epoch: 1,
				Built: [ { ...Empty, Key: "next" } ], Removed: [] } );
			expect( ack ).toHaveBeenCalledTimes( 18 );
			expect( ack.mock.calls.some( ( [ m ] ) => m.Token === 3 ) )
				.toBe( false );
			receiver.Handle( { Type: "impact", Epoch: 1, Token: 99,
				Version: 3, Keys: [ "next" ] } );
			receiver.Handle( { Type: "begin", Epoch: 2, Settings: null } );
			receiver.Handle(
				{
					Type: "chunks",
					Epoch: 1,
					Built: [ { ...Empty, Key: "next", Version: 3 } ],
					Removed: [],
				},
			);
			expect( ack ).toHaveBeenCalledTimes( 18 );
			receiver.Dispose();
			const silent = new CsSdfRenderReceiver( new CsScene() );

			silent.Handle( { Type: "begin", Epoch: 1, Settings: null } );
			silent.Handle( { Type: "impact", Epoch: 1, Token: 1, Version: 0,
				Keys: [] } );
			silent.Dispose();
		},
	);

	it( "maps a folded client edit to the host version before registering it",
		async () => {
			const sent: SdfToRender[] = [];
			const reply = vi.fn();
			const host = new SdfWorkerHost( {
				ToGameLogic: reply, ToRender: ( m ) => sent.push( m ),
				ToPhysics: () => undefined,
			}, { Spawn: () => new FakeWorker(), Fetch: vi.fn(), Workers: 1,
				PoolMs: Infinity } );
			const client = new SdfClient( () => undefined );

			await host.HandleGameLogic( { Type: "load", Epoch: 1, Scene: {
				Base: { Bake: { Edits: [], Ground: 0,
					Bounds: [ -2, -2, -2, 2, 2, 2 ], Spacing: 0.5 } },
				CellSize: 1, ChunkCells: 2, Radius: 1, VolumeTexels: 0,
			} } );
			client.MaxEdits = 1;
			client.Add( Sphere );
			await host.HandleGameLogic( { Type: "tick", Focus: [ 0, 0, 0 ],
				Delta: client.Edits.TakeDelta(), Dynamic: null } );
			const edit = client.Add( Sphere );
			const bounds = client.Edits.Reach( edit );

			await host.HandleGameLogic( { Type: "tick", Focus: [ 0, 0, 0 ],
				Delta: client.Edits.TakeDelta(), Dynamic: null, Impacts: [
					{ Epoch: 1, Token: 1, Bounds: bounds },
					{ Epoch: 0, Token: 2, Bounds: bounds },
				] } );
			const watches = sent.filter( ( m ) => m.Type === "impact" );

			expect( watches ).toHaveLength( 1 );
			expect( watches[0]!.Version ).toBe( host.World!.Edits.Version );
			expect( watches[0]!.Version )
				.toBeGreaterThan( client.Edits.Version );
			expect( watches[0]!.Keys.length ).toBeGreaterThan( 0 );
			host.HandleRender( { Type: "impact", Epoch: 0, Token: 1 } );
			const count = reply.mock.calls.length;

			host.HandleRender( { Type: "impact", Epoch: 1, Token: 1 } );
			expect( reply ).toHaveBeenCalledTimes( count + 1 );
			await host.HandleGameLogic(
				{ Type: "load", Epoch: 2, Scene: null },
			);
			host.HandleRender( { Type: "impact", Epoch: 1, Token: 1 } );
		} );

	it( "tracks retained LOD chunks and excludes boxes outside the active area",
		() => {
			const chunks = new SdfMeshChunks(
				new SdfField( new EditList(), new GroundPlane( 0 ) ),
				{ CellSize: 1, ChunkCells: 2, Radius: 1, Levels: 2 },
			);
			const box = CreateAabb( -2, -2, -2, 2, 2, 2 );
			const before = chunks.AffectedKeys( box );

			expect( before.length ).toBeGreaterThan( 0 );
			expect( chunks.AffectedKeys(
				CreateAabb( 1000, 1000, 1000, 1001, 1001, 1001 ),
			) ).toEqual( [] );
			chunks.CenterOn( 20, 0, 0 );
			expect( chunks.AffectedKeys( box ) ).toEqual(
				expect.arrayContaining( before ),
			);
			chunks.Dispose();
		} );
} );
