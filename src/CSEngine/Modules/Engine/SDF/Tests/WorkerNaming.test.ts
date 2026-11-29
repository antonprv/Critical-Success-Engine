// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it, vi } from "vitest";
import * as Sdf from "../Source/Index";
import * as Client from "../Source/Engine/SdfClient";
import * as Host from "../Source/Engine/SdfWorkerHost";
import * as Mesh from "../Source/Workers/MeshWorkerHost";
import * as Pool from "../Source/Workers/SdfMeshWorkers";
import { FakeWorker } from "./FakeWorker";

it.each( [
	[ Client, "SdfClient", "CSSdfClient" ],
	[ Host, "SdfWorkerHost", "CSSdfWorkerHost" ],
	[ Mesh, "MeshWorkerHost", "CSSdfMeshWorkerHost" ],
	[ Pool, "SdfMeshWorkers", "CSSdfMeshWorkers" ],
] as const )( "preserves direct and barrel identity for %s %s",
	( api, legacy, canonical ) => {
		const previous = Reflect.get( api, legacy );
		expect( previous.name ).toBe( canonical );
		expect( Reflect.get( api, canonical ) ).toBe( previous );
		expect( Reflect.get( Sdf, legacy ) ).toBe( previous );
		expect( Reflect.get( Sdf, canonical ) ).toBe( previous );
	},
);

it( "preserves the client and host load and pause messages", async () => {
	const post = vi.fn();
	const receive = vi.fn();
	const render = vi.fn();
	const physics = vi.fn();
	const client = new Sdf.SdfClient( post );
	const host = new Sdf.SdfWorkerHost(
		{ ToGameLogic: receive, ToRender: render, ToPhysics: physics },
		{
			Spawn: () => new FakeWorker(),
			Fetch: async () => new ArrayBuffer( 0 ),
		},
	);

	expect( client.constructor.name ).toBe( "CSSdfClient" );
	expect( host.constructor.name ).toBe( "CSSdfWorkerHost" );
	client.Load( null );
	expect( post ).toHaveBeenLastCalledWith(
		{ Type: "load", Epoch: 1, Scene: null }, [],
	);
	await host.HandleGameLogic( { Type: "load", Epoch: 1, Scene: null } );
	expect( render ).toHaveBeenCalledWith(
		{ Type: "begin", Epoch: 1, Settings: null }, [],
	);
	expect( physics ).toHaveBeenCalledWith(
		{ Type: "begin", Epoch: 1, Layer: 1, Mask: -1 }, [],
	);
	expect( receive ).toHaveBeenCalledWith(
		{ Type: "loaded", Epoch: 1, Error: null },
	);
	const ready = vi.fn();

	client.SetPaused( true, { Token: 7, Ready: ready } );
	expect( post ).toHaveBeenLastCalledWith(
		{ Type: "set-paused", Paused: true, Token: 7 }, [],
	);
	await host.HandleGameLogic(
		{ Type: "set-paused", Paused: true, Token: 7 },
	);
	expect( receive )
		.toHaveBeenLastCalledWith( { Type: "pause-ready", Token: 7 } );
	client.Handle( { Type: "pause-ready", Token: 7 } );
	expect( ready ).toHaveBeenCalledOnce();
} );

it(
	"keeps mesh worker initialization and disposal with canonical classes",
	() => {
		const base = Sdf.SdfBakedLayer.Bake(
			new Sdf.CSSdfField(
				new Sdf.CSSdfEditList(),
				new Sdf.GroundPlane( 0 ),
			),
			{ Bounds: Sdf.CreateAabb( -1, -1, -1, 1, 1, 1 ), Spacing: 0.5 },
		);
		const world = new Sdf.CSSdfWorld( base );
		const workers: FakeWorker[] = [];
		const pool = new Sdf.SdfMeshWorkers(
			world,
			{ CellSize: 0.5, ChunkCells: 4, Radius: 1, Workers: 2 },
			() => {
				const worker = new FakeWorker();
				workers.push( worker );
				return worker;
			},
		);

		try {
			expect( pool.constructor.name ).toBe( "CSSdfMeshWorkers" );
			expect( pool.Workers ).toBe( 2 );
			expect( workers ).toHaveLength( 2 );
			for ( const worker of workers ) {
				expect( worker.Host.constructor.name )
					.toBe( "CSSdfMeshWorkerHost" );
			}
		} finally {
			pool.Dispose();
		}
		expect( workers.every( worker => worker.Terminated ) ).toBe( true );
	},
);
