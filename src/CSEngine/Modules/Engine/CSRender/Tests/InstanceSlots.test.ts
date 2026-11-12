/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { BoxGeometry, MeshLambertMaterial, MeshLambertNodeMaterial, PerspectiveCamera, Scene } from "three/webgpu";
import { CsInstances, GpuInstanceFloats, GpuInstanceUpload } from "../Source/Index";

describe( "entity-addressed GPU instances", () => {
	it.each( [ "storage", "texture" ] as const )( "keeps %s rows through growth, compaction, reuse and stale disposal", kind => {
		const upload = new GpuInstanceUpload( kind );
		const parent = new Scene();
		const make = () => new CsInstances( parent, new BoxGeometry(), new MeshLambertNodeMaterial(), 1, upload, null, true );
		const first = make(),
			second = make(),
			slots = new Uint32Array( 3 );
		const row = ( slot: number ) => [ upload.Table.Data[slot * GpuInstanceFloats + 12], upload.Table.Data[slot * GpuInstanceFloats + 28] ];

		first.Add( 1, [ 1, 0, 0, 0, 0, 0, 1 ], [ 1, 0, 0 ], 17 );
		second.Add( 2, [ 2, 0, 0, 0, 0, 0, 1 ], [ 0, 1, 0 ], 3 );
		first.Flush(); second.Flush(); upload.AdvanceFrame();
		first.SetPose( 0, 8, 0, 0, 0, 0, 0, 1 ); first.Flush();
		first.Add( 3, [ 4, 0, 0, 0, 0, 0, 1 ], [ 0, 0, 1 ], 1 ); first.Flush();
		expect( first.CopySlots( slots, 0 ) ).toBe( 2 );
		expect( Array.from( slots.subarray( 0, 2 ) ) ).toEqual( [ 17, 1 ] );
		expect( row( 17 ) ).toEqual( [ 8, 1 ] );
		expect( row( 3 ) ).toEqual( [ 2, 2 ] );
		expect( first.Remove( 0 ) ).toBe( 3 ); first.Flush();
		expect( first.CopySlots( slots, 0 ) ).toBe( 1 );
		expect( slots[0] ).toBe( 1 );
		second.Add( 4, [ 40, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ], 17 ); second.Flush();
		expect( row( 17 ) ).toEqual( [ 40, 40 ] );
		first.Dispose();
		second.Add( 5, [ 50, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ], 1 ); second.Flush();
		first.Dispose(); // Must not clear the newer owner of row 1.
		expect( () => upload.TakeEntitySlot( 1, {} ) ).toThrow( /already/ );
		expect( row( 1 ) ).toEqual( [ 50, 50 ] );
		second.Dispose(); upload.Dispose();
	} );

	it( "maps camera and shadow lists to stable global rows and reseeds a shown occupant", () => {
		const upload = new GpuInstanceUpload( "storage" );
		const pool = new CsInstances( new Scene(), new BoxGeometry(), new MeshLambertNodeMaterial(), 1, upload, null, true );
		const camera = new PerspectiveCamera( 60, 1, 0.1, 50 ),
			shadow = new PerspectiveCamera(),
			slots = new Uint32Array( 3 );

		camera.position.set( 0, 0, 5 ); camera.lookAt( 0, 0, 0 );
		pool.Add( 1, [ 0, 0, 0, 0, 0, 0, 1 ], [ 1, 0, 0 ], 50 );
		pool.Add( 2, [ 1000, 0, 0, 0, 0, 0, 1 ], [ 0, 0, 1 ], 2 ); pool.Flush();
		pool.Cull( camera ); pool.Select( camera );
		expect( pool.CopySlots( slots, 0 ) ).toBe( 1 ); expect( slots[0] ).toBe( 50 );
		pool.Select( shadow );
		expect( pool.CopySlots( slots, 0 ) ).toBe( 2 ); expect( Array.from( slots.subarray( 0, 2 ) ) ).toEqual( [ 50, 2 ] );
		pool.SetVisible( 0, false ); pool.Flush(); upload.AdvanceFrame();
		pool.SetPose( 0, 1, 0, 0, 0, 0, 0, 1 ); pool.SetVisible( 0, true ); pool.Flush();
		expect( upload.Table.Data[50 * GpuInstanceFloats + 28] ).toBe( 1 );
		pool.Dispose(); upload.Dispose();
	} );

	it( "rejects invalid, duplicate and mixed namespaces without changing an occupant", () => {
		const upload = new GpuInstanceUpload( "storage" );
		const pool = new CsInstances( new Scene(), new BoxGeometry(), new MeshLambertNodeMaterial(), 1, upload, null, true );

		for ( const slot of [ -1, 0.5, NaN, 0xffffffff ] ) {
			expect( () => pool.Add( 1, [ 0, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ], slot ) ).toThrow( RangeError );
		}
		expect( pool.Count ).toBe( 0 );
		pool.Add( 1, [ 1, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ], 3 );
		expect( () => pool.Add( 2, [ 2, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ], 3 ) ).toThrow( /already/ );
		expect( () => upload.Claim( 1 ) ).toThrow( /cannot share/ );
		expect( () => upload.Claim( 1, true ) ).toThrow( /cannot share/ );
		const legacy = new GpuInstanceUpload( "storage" );

		legacy.Claim( 1 );
		expect( () => legacy.Claim( 0, true ) ).toThrow( /cannot share/ );
		expect( () => legacy.TakeEntitySlot( 0, {} ) ).toThrow( /cannot share/ );
		pool.Dispose(); upload.Dispose(); legacy.Dispose();
	} );

	it( "rebuilds GPU draw IDs when equal-count replacement changes their render slots", () => {
		const upload = new GpuInstanceUpload( "storage" );
		const attach = vi.spyOn( upload, "Attach" );
		const pool = new CsInstances( new Scene(), new BoxGeometry(), new MeshLambertNodeMaterial(), 1, upload, null, true );
		const draw = attach.mock.lastCall![2] as { array: Uint32Array; };

		pool.Add( 1, [ 1, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ], 7 ); pool.Flush();
		expect( draw.array[0] ).toBe( 7 );
		pool.Remove( 0 );
		pool.Add( 2, [ 2, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ], 8 ); pool.Flush();
		expect( draw.array[0] ).toBe( 8 );
		pool.Dispose(); upload.Dispose();
	} );

	it( "can address entity rows with a non-node material without a draw-ID attribute", () => {
		const upload = new GpuInstanceUpload( "storage" );
		const pool = new CsInstances( new Scene(), new BoxGeometry(), new MeshLambertMaterial(), 1, upload, null, true );
		const slots = new Uint32Array( 2 );

		pool.Add( 1, [ 1, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ], 8 );
		pool.Add( 2, [ 2, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ], 9 ); pool.Flush();
		expect( pool.CopySlots( slots, 0 ) ).toBe( 2 );
		expect( Array.from( slots ) ).toEqual( [ 8, 9 ] );
		pool.Dispose(); upload.Dispose();
	} );

	it( "keeps legacy uploads isolated on the same frame boundary and supports non-node materials", () => {
		const upload = new GpuInstanceUpload( "texture" );
		const fallback = upload.Pooled;
		const pool = new CsInstances( new Scene(), new BoxGeometry(), new MeshLambertMaterial(), 1, fallback );
		const noGpu = new CsInstances( new Scene(), new BoxGeometry(), new MeshLambertNodeMaterial(), 1, null, null, true );

		expect( upload.Pooled ).toBe( fallback );
		expect( noGpu.EntitySlots ).toBe( false );
		noGpu.Add( 1, [ 1, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ] ); noGpu.Flush();
		pool.Add( 1, [ 1, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ] ); pool.Flush(); upload.AdvanceFrame();
		pool.SetPose( 0, 5, 0, 0, 0, 0, 0, 1 ); pool.Flush();
		expect( fallback.Table.Data[28] ).toBe( 1 );
		upload.AdvanceFrame();
		expect( fallback.Table.Data[28] ).toBe( 5 );
		expect( upload.Publish() ).toBeNull();
		expect( fallback.Table.Dirty() ).toBeNull();
		pool.Dispose(); noGpu.Dispose(); upload.Dispose();
	} );
	it( "draws the render slot rather than a pool-local row", () => {
		const upload = new GpuInstanceUpload( "storage" );
		const pool = new CsInstances( new Scene(), new BoxGeometry(), new MeshLambertNodeMaterial(), 1, upload, null, true );
		const slots = new Uint32Array( 1 );

		pool.Add( 7, [ 3, 0, 0, 0, 0, 0, 1 ], [ 1, 0, 0 ], 23 );
		pool.Flush();
		expect( pool.CopySlots( slots, 0 ) ).toBe( 1 );
		expect( slots[0] ).toBe( 23 );
		expect( upload.Table.Data[23 * GpuInstanceFloats + 12] ).toBe( 3 );
		pool.Dispose();
		upload.Dispose();
	} );
} );
