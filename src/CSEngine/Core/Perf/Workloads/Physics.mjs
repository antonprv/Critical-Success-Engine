// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSPhysicsWorldBridge } from "../../Source/Workers/Physics/PhysicsWorld.ts";
import { PhysicsWorld as ReferenceWorld } from "physics-world-reference";
import { CSPhysicsWasmLoader } from "../../Source/Workers/Physics/PhysicsWasmLoader.ts";
import { runMeshSweepScenario } from "../../../Modules/Physics/Bridge/Profiling/MeshSweeps.mjs";
import { EPhysBodyType, EPhysObjectKind, EPhysOpType, EPhysQueryType, EPhysShape,
	EPhysState } from "../../Source/Workers/Common/CommonEnums.ts";

async function Bridge() {
	self.postMessage( { phase: "Loading physics runtime" } );
	const native = await new CSPhysicsWasmLoader().Load();

	self.postMessage( { phase: "Physics runtime ready" } );
	let calls = {};
	let failure = null;
	const names = new Set( [ ...Object.keys( native ),
		...Object.keys( Object.getPrototypeOf( native ) ) ] );
	const bridge = Object.fromEntries( [ ...names ].filter( name => typeof native[name] === "function" ).map( name => [ name,
		( ...args ) => {
			calls[name] = ( calls[name] ?? 0 ) + 1;
			if ( name === "ChunkBuffer" ) calls.chunkCopiedBytes = ( calls.chunkCopiedBytes ?? 0 ) + args[0];
			try {
				return native[name]( ...args );
			} catch ( error ) {
				failure ??= `${ name }: ${ String( error ) }`;
				throw error;
			}
		},
	] ) );

	return { bridge, Counts: () => ( { ...calls } ), Failure: () => failure,
		Reset: () => { calls = {}; failure = null; } };
}

export async function MeshSweeps() {
	const probe = await Bridge();
	const queries = runMeshSweepScenario( probe.bridge );

	return { queries, calls: probe.Counts(),
		scope: "closest mesh hit before/after broadphase updates; varying radius, distance and position" };
}

export async function Colliders() {
	const probe = await Bridge();
	const Run = ( World ) => {
		const world = new World( probe.bridge );

		world.CreateWorld( { gravity: [ 0, -9.81, 0 ] } );
		probe.Reset();
		const meshes = Array.from( { length: 128 }, ( _, key ) => {
			const positions = new Float32Array( 32 * 32 * 3 );
			const indices = new Uint16Array( 31 * 31 * 6 );
			let at = 0;

			for ( let z = 0; z < 32; z++ ) for ( let x = 0; x < 32; x++ ) {
				positions.set( [ x + key * 40, 0, z ], ( x + z * 32 ) * 3 );
				if ( x < 31 && z < 31 ) {
					const i = x + z * 32;

					indices.set( [ i, i + 32, i + 1, i + 1, i + 32, i + 33 ], at );
					at += 6;
				}
			}
			return { operation: EPhysOpType.SdfChunk, key: String( key ), positions,
				indices, layer: 1, mask: -1, ownerId: key + 1 };
		} );
		const answers = [];
		const start = performance.now();

		for ( let round = 0; round < 8; round++ ) {
			for ( let key = 0; key < meshes.length; key++ ) {
				const mesh = meshes[key];

				if ( key % 8 === round ) mesh.positions[1] = ( round + 1 ) * 0.01;
				world.ApplyCommands( [ mesh ], () => {} );
				world.ApplyCommands( [ { operation: EPhysOpType.Query, queryId: key,
					query: { type: EPhysQueryType.SweepSphere,
						origin: [ key * 40 + 0.25, 5, 0.25 ],
						direction: [ 0, -1, 0 ], maxDistance: 10,
						radius: 0.1, layer: 1, mask: -1 } } ], message => {
					if ( message.state === EPhysState.QueryResult ) {
						answers.push( Array.from( message.results.slice( 0, 13 ) ) );
					}
				} );
			}
		}
		const durationMs = performance.now() - start;
		const result = { calls: probe.Counts(), durationMs,
			retainedGeometryBytes: [ ...world._sdfChunks.values() ].reduce(
				( bytes, chunk ) => bytes + ( chunk.positionBits?.byteLength ?? 0 )
					+ ( chunk.indices?.byteLength ?? 0 ), 0 ), answers };

		probe.bridge.DestroyWorld();
		return result;
	};
	const reference = Run( ReferenceWorld );
	const candidate = Run( CSPhysicsWorldBridge );
	const same = JSON.stringify( reference.answers ) === JSON.stringify( candidate.answers );
	const hits = candidate.answers.filter( answer => answer[1] === 1 ).length;

	delete reference.answers;
	delete candidate.answers;
	if ( !same || hits !== 1024 ) throw new Error( `Collider oracle failed: same=${ same }, hits=${ hits }` );
	return { reference, candidate, same, hits, updates: 1024, chunks: 128,
		scope: "real WASM mesh builds and sphere sweeps; diagnostic times, no clock-qualified speed claim" };
}

export async function Bodies( count, mode ) {
	const probe = await Bridge();
	const world = new CSPhysicsWorldBridge( probe.bridge );

	world.CreateWorld( { gravity: [ 0, 0, 0 ] } );
	probe.Reset();
	const type = mode === "static" ? EPhysBodyType.Static
		: mode === "kinematic" ? EPhysBodyType.Kinematic : EPhysBodyType.Dynamic;
	const start = performance.now();

	for ( let i = 0; i < count; i++ ) {
		const id = i + 1;

		world.ApplyCommands( [ { operation: EPhysOpType.SpawnBody, entityId: id,
			bodyType: type, shape: { shape: EPhysShape.Sphere, radius: 0.3 },
			transform: [ i % 512 * 2, 0, Math.floor( i / 512 ) * 2, 0, 0, 0, 1 ],
			layer: 1, mask: -1, objectKind: EPhysObjectKind.Solid, mass: 1 } ], () => {} );
		if ( probe.Failure() || !world._entities.has( id ) ) {
			// The world catches command failures; stop before issuing any more
			// native calls into a possibly invalid simulation.
			return { count, mode, failed: true, spawned: i,
				failure: probe.Failure() ?? "Body was not registered", calls: probe.Counts() };
		}
		if ( mode === "sleeping" ) {
			world.ApplyCommands( [ { operation: EPhysOpType.SetAwake, entityId: id, awake: false } ], () => {} );
		}
	}
	const loadMs = performance.now() - start;
	const steps = [];

	for ( let i = 0; i < 3; i++ ) {
		const from = performance.now();
		const step = world.Step( 1 / 60 );

		steps.push( { durationMs: performance.now() - from, bodyCount: step.bodyCount } );
	}
	const verifiedOwners = [];
	const indices = new Set( [ 0, count - 1 ] );
	for ( let boundary = 4096; boundary < count; boundary *= 2 ) {
		indices.add( boundary - 1 );
		indices.add( boundary );
	}
	for ( const index of indices ) {
		world.ApplyCommands( [ { operation: EPhysOpType.Query, queryId: index,
			query: { type: EPhysQueryType.SweepSphere,
				origin: [ index % 512 * 2, 3, Math.floor( index / 512 ) * 2 ],
				direction: [ 0, -1, 0 ], maxDistance: 5,
				radius: 0.1, layer: 1, mask: -1 } } ], message => {
			if ( message.state === EPhysState.QueryResult ) {
				if ( message.results[1] !== 1 || message.results[12] !== index + 1 ) {
					throw new Error( `Collision metadata lost at body ${ index + 1 }` );
				}
				verifiedOwners.push( index + 1 );
			}
		} );
	}
	if ( verifiedOwners.length !== indices.size ) throw new Error( "Missing capacity-boundary queries" );
	const calls = probe.Counts();
	const wasmMemoryBytes = probe.bridge.QueryResult().buffer.byteLength;
	const expected = type === EPhysBodyType.Static ? calls.AddStaticBody
		: type === EPhysBodyType.Kinematic ? calls.AddKinematicBody : calls.AddDynamicBody;

	if ( expected !== count || world._entities.size !== count ) throw new Error( "Incomplete physics population" );

	probe.bridge.DestroyWorld();
	return { count, mode, calls, loadMs, steps, wasmMemoryBytes, verifiedOwners,
		scope: "real WASM separated spheres; no dense-contact or render workload" };
}
