// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import * as StoreApi from "../Source/Engine/Core/TransformStore";
import * as HistoryApi from "../Source/Engine/Core/PoseHistoryStore";
import * as SyncApi from "../Source/Engine/Core/SyncTracker";

import { Transform } from "../Source/Engine/Core/Transform";
import {
	PoseStride,
	CSTransformQuaternionProxy,
	CSTransformVectorProxy,
	CSTransformStore,
} from "../Source/Engine/Core/TransformStore";
import { FQuat } from "../Source/Engine/Math/Quat";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { MeshRenderer } from "../Source/Engine/Components/MeshRenderer";
import { ERendMesh } from "../Source/Workers/Common/CommonEnums";
import { MakeEngine } from "./engine";

describe( "TransformStore - the poses in dense arrays", () => {
	it.each( [false, true] )( "detaches pose views (legacy=%s)", legacy => {
		const store = new CSTransformStore();
		const transform = new Transform( store );
		const at = transform.Slot * PoseStride;
		const position = new CSTransformVectorProxy( store, at, legacy );
		const rotation = new CSTransformQuaternionProxy( store, at + 3, legacy );
		const q = Math.SQRT1_2;
		transform.Position.Set( 2, 3, 5 );
		transform.Rotation.Set( 0, 0, q, q );

		position.Detach();
		rotation.Detach();

		expect( position.ToTuple() ).toEqual( legacy ? [2, 5, -3] : [2, 3, 5] );
		expect( rotation.ToTuple() )
			.toEqual( legacy ? [0, q, 0, q] : [0, 0, q, q] );
		position.Set( 7, 11, 13 );
		rotation.Set( 1, 0, 0, 0 );
		expect( transform.Position.ToTuple() ).toEqual( [2, 3, 5] );
		expect( transform.Rotation.ToTuple() ).toEqual( [0, 0, q, q] );
		transform.Release();
		const replacement = new Transform( store );
		expect( replacement.Slot * PoseStride ).toBe( at );
		replacement.Position.Set( 17, 19, 23 );
		expect( position.ToTuple() ).toEqual( [7, 11, 13] );
		expect( rotation.ToTuple() ).toEqual( [1, 0, 0, 0] );
	} );

	it( "notifies only interpolation transitions, including release", () => {
		const store = new CSTransformStore();
		const transform = new Transform( store );
		const transitions: number[] = [];

		store.OnInterpolationChanged = ( slot ) => transitions.push(
			store.Interpolated[slot]!,
		);
		transform.IsPhysicsDriven = true; // Still no history.
		transform.PushPhysicsPose( new FVec3(), FQuat.Identity(), 1 );
		transform.PushPhysicsPose( new FVec3(), FQuat.Identity(), 2 );
		transform.IsPhysicsDriven = false;
		transform.IsPhysicsDriven = false;
		transform.IsPhysicsDriven = true;
		transform.Release();
		expect( transitions ).toEqual( [1, 0, 1, 0] );
	} );
	it(
		"a transform's pose is its slot's numbers: written through every "
			+ "Vec3 and Quat method",
		() => {
			const store = new CSTransformStore();
			const transform = new Transform( store );
			const at = transform.Slot * PoseStride;

			expect( transform.Position ).toBeInstanceOf( CSTransformVectorProxy );
			expect( [ ...store.Poses.subarray( at, at + 7 ) ] )
				.toEqual( [ 0, 0, 0, 0, 0, 0, 1 ] );
			transform.Position.Set( 1, 2, 3 );
			transform.Position.AddInPlace( new FVec3( 1, 1, 1 ) );
			transform.Rotation.CopyFrom( new FQuat( 0, 1, 0, 0 ) );
			expect( [ ...store.Poses.subarray( at, at + 7 ) ] )
				.toEqual( [ 2, 3, 4, 0, 1, 0, 0 ] );
			expect( transform.Position.ToTuple() ).toEqual( [ 2, 3, 4 ] );
			expect( transform.Rotation.ToTuple() ).toEqual( [ 0, 1, 0, 0 ] );
			// a vector made from it is a plain one
			expect( transform.Position.Clone?.() ?? new FVec3() )
				.toBeInstanceOf( FVec3 );
		},
	);

	it(
		"grows with the poses kept; a slot given back is the next one taken, "
			+ "as new; the released transform keeps its pose as its own",
		() => {
			const store = new CSTransformStore();
			const transforms = Array.from(
				{ length: 70 },
				() => new Transform( store ),
			);

			transforms[3]!.Position.Set( 7, 8, 9 );
			store.Sent[3 * PoseStride] = 5;
			expect( store.Used ).toBe( 70 );
			expect( transforms[3]!.Position.ToTuple() ).toEqual( [ 7, 8, 9 ] );
			expect( store.Sent[3 * PoseStride] ).toBe( 5 );

			const gone = transforms[3]!;

			gone.Rotation.Set( 0, 0, 1, 0 );
			gone.Release();
			gone.Release(); // twice: nothing more
			expect( gone.Slot ).toBe( -1 );
			const next = new Transform( store );

			expect( next.Slot ).toBe( 3 );
			expect( next.Position.ToTuple() ).toEqual( [ 0, 0, 0 ] );
			expect( Number.isNaN( store.Sent[3 * PoseStride]! ) ).toBe( true );
			// the old one is its own now: the new one's numbers untouched
			expect( gone.Position.ToTuple() ).toEqual( [ 7, 8, 9 ] );
			expect( gone.Rotation.ToTuple() ).toEqual( [ 0, 0, 1, 0 ] );
			gone.Position.Set( 1, 1, 1 );
			gone.Rotation.W = 0.5;
			expect( next.Position.ToTuple() ).toEqual( [ 0, 0, 0 ] );
			expect( next.Rotation.W ).toBe( 1 );
			// a transform without a store: its own vectors, nothing to give
			// back
			const own = new Transform();

			own.Release();
			expect( [ own.Slot, own.Position instanceof CSTransformVectorProxy ] )
				.toEqual( [ -1, true ] );
		},
	);

	it( "marks a slot drawn from physics poses (and a new one not)", () => {
		const store = new CSTransformStore();
		const transform = new Transform( store );

		expect( [ store.Interpolated[transform.Slot], transform.Interpolates ] )
			.toEqual( [ 0, false ] );
		transform.IsPhysicsDriven = true;
		expect( store.Interpolated[transform.Slot] ).toBe( 0 );
		transform.PushPhysicsPose( new FVec3( 1, 0, 0 ), FQuat.Identity(), 1 );
		expect( [ store.Interpolated[transform.Slot], transform.Interpolates ] )
			.toEqual( [ 1, true ] );
		expect( store.HistorySlots[transform.Slot] ).toBe( 0 );
		transform.IsPhysicsDriven = false;
		expect( [ store.Interpolated[transform.Slot], transform.Interpolates ] )
			.toEqual( [ 0, false ] );
		transform.IsPhysicsDriven = true;
		expect( store.Interpolated[transform.Slot] ).toBe( 1 );
		transform.Release();
		expect( store.Interpolated[new Transform( store ).Slot] ).toBe( 0 );
		// views made apart from a transform write where they point
		const vector = new CSTransformVectorProxy( store, 0 );
		const rotation = new CSTransformQuaternionProxy( store, 3 );

		vector.Z = 4;
		rotation.Y = 2;
		expect( [ store.Poses[2], store.Poses[4] ] ).toEqual( [ 4, 2 ] );
	} );

	it(
		"can return a dense transform from script rotation to its physics "
			+ "timeline",
		() => {
			const store = new CSTransformStore();
			const transform = new Transform( store );
			const out = new Float64Array( 7 );

			transform.PushPhysicsPose(
				new FVec3( 2, 3, 4 ),
				FQuat.Identity(),
				1,
			);
			store.History.WriteInterpolated( store.HistorySlots[transform.Slot]!, 1, out, 0 );
			expect( [ ...out ] ).toEqual( [ 2, 3, 4, 0, 0, 0, 1 ] );
			transform.Rotation.CopyFrom( new FQuat( 0, 1, 0, 0 ) );
			transform.DrawScriptRotation = true;
			transform.WriteInterpolated( 1, out, 0 );
			expect( [ ...out ] ).toEqual( [ 2, 3, 4, 0, 1, 0, 0 ] );
			transform.DrawScriptRotation = false;
			transform.WriteInterpolated( 1, out, 0 );
			expect( [ ...out ] ).toEqual( [ 2, 3, 4, 0, 0, 0, 1 ] );
			const standalone = new Transform();

			standalone.DrawScriptRotation = false;
			standalone.WriteInterpolated( 1, out, 0 );
			expect( [ ...out ] ).toEqual( [ 0, 0, 0, 0, 0, 0, 1 ] );
		},
	);
} );

describe( "EntityWorld - the renderables in a row", () => {
	it( "keeps scene-local and session ids distinct", () => {
		const t = MakeEngine();
		const first = t.world.Spawn( {
			name: "One", localEntityId: "actor", components: [],
		} );
		const second = t.world.Spawn( {
			name: "Two", localEntityId: "actor", components: [],
		} );
		const unnamed = t.world.Spawn( { name: "Three", components: [] } );
		expect( first.LocalEntityId ).toBe( "actor" );
		expect( second.LocalEntityId ).toBe( "actor" );
		expect( second.Id ).not.toBe( first.Id );
		expect( unnamed.LocalEntityId ).toBeUndefined();
		t.world.DestroyAll();
	} );

	it(
		"keeps their slots dense: a removed one takes the last one's "
			+ "place; grows",
		() => {
			const t = MakeEngine();
			const box = Comp( MeshRenderer, {
				Mesh: { shape: ERendMesh.Box, size: [ 1, 1, 1 ] },
			} );
			const entities = Array.from(
				{ length: 70 },
				( _, i ) => t.world.Spawn( Ent( `Box${ i }`, [ box ] ) ),
			);

			t.world.FlushLifecycle();
			expect( t.world.RenderCount ).toBe( 70 );
			const second = entities[1]!;

			t.world.AddRenderable( second ); // again: nothing changes
			expect( t.world.RenderCount ).toBe( 70 );
			entities[0]!.Destroy();
			t.world.FlushDestroyed();
			const last = entities[69]!;

			expect( t.world.RenderCount ).toBe( 69 );
			expect( t.world.RenderList[0] ).toBe( last );
			expect( t.world.RenderSlots[0] ).toBe( last.LegacyTransform.Slot );
			// the last one itself goes: nothing to move
			t.world.RemoveRenderable( t.world.RenderList[68]!.Id );
			t.world.RemoveRenderable( 123456 ); // not one: nothing
			expect( t.world.RenderCount ).toBe( 68 );
			t.world.DestroyAll();
			expect( [ t.world.RenderCount, t.world.Renderables.size ] )
				.toEqual( [ 0, 0 ] );
		},
	);
} );

it( "keeps legacy storage and synchronization constructors", () => {
	expect( StoreApi.TransformStore ).toBe( StoreApi.CSTransformStore );
	expect( HistoryApi.PoseHistoryStore ).toBe( HistoryApi.CSPoseHistoryStore );
	expect( SyncApi.SyncTracker ).toBe( SyncApi.CSSyncTracker );
} );

it( "preserves legacy transform view constructors", async () => {
	const api = await import( "../Source/Engine/Core/TransformStore" );
	expect( api.StoredVec3 ).toBe( api.CSTransformVectorProxy );
	expect( api.StoredQuat ).toBe( api.CSTransformQuaternionProxy );
} );

it( "preserves the legacy transform constructor", async () => {
	const api = await import( "../Source/Engine/Core/Transform" );
	expect( api.Transform ).toBe( api.CSTransform );
} );
