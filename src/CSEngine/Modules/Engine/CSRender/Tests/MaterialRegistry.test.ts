/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { BoxGeometry, MeshLambertMaterial, Scene } from "three/webgpu";
import { CsInstances, GpuInstanceFloats, GpuInstanceUpload, GpuMaterialRegistry, MaxGpuMaterialIndex } from "../Source/Index";

describe( "material identities in instance rows", () => {
	it( "shares identity by object, keeps independent owners and never disposes borrowed materials", () => {
		const registry = new GpuMaterialRegistry();
		const material = new MeshLambertMaterial(),
			equalValues = new MeshLambertMaterial();
		const first = {},
			second = {},
			unrelated = {};
		const disposed = vi.fn();

		material.addEventListener( "dispose", disposed );
		expect( registry.Count ).toBe( 0 ); expect( registry.Get( 0 ) ).toBeNull();
		const index = registry.Acquire( material, first );

		expect( registry.Acquire( material, first ) ).toBe( index );
		expect( registry.Acquire( material, second ) ).toBe( index );
		const other = registry.Acquire( equalValues, unrelated );

		expect( other ).not.toBe( index ); expect( registry.Count ).toBe( 2 );
		registry.Release( 0, first ); registry.Release( index, unrelated );
		registry.Release( index, first ); registry.Release( index, first );
		expect( registry.Get( index ) ).toBe( material );
		registry.Release( index, second );
		expect( registry.Get( index ) ).toBeNull();
		const fresh = registry.Acquire( new MeshLambertMaterial(), first );

		expect( fresh ).toBeGreaterThan( other );
		expect( registry.Acquire( material, second ) ).toBe( index );
		registry.Release( index, first );
		expect( registry.Get( index ) ).toBe( material );
		expect( disposed ).not.toHaveBeenCalled();
	} );

	it( "rejects new identities before float32 precision is lost while existing ones remain valid", () => {
		const registry = new GpuMaterialRegistry();
		const material = new MeshLambertMaterial(),
			owner = {};

		( registry as unknown as { _next: number; } )._next = MaxGpuMaterialIndex;
		const index = registry.Acquire( material, owner );

		expect( index ).toBe( MaxGpuMaterialIndex );
		expect( new Float32Array( [ index ] )[0] ).toBe( index );
		expect( () => registry.Acquire( new MeshLambertMaterial(), {} ) ).toThrow( RangeError );
		registry.Release( index, owner );
		expect( registry.Acquire( material, owner ) ).toBe( index );
	} );

	it( "shares main and compatibility identities but keeps the same owner's table leases independent", () => {
		const upload = new GpuInstanceUpload( "storage" ),
			pooled = upload.Pooled;
		const material = new MeshLambertMaterial(),
			owner = {};
		const index = upload.TakeMaterial( material, owner );

		expect( pooled.Materials ).toBe( upload.Materials );
		expect( pooled.TakeMaterial( material, owner ) ).toBe( index );
		expect( upload.TakeMaterial( material, owner ) ).toBe( index );
		expect( () => upload.TakeMaterial( new MeshLambertMaterial(), owner ) ).toThrow( /another material/ );
		pooled.Dispose();
		expect( upload.Materials.Get( index ) ).toBe( material );
		upload.FreeMaterial( {} );
		upload.Dispose(); upload.FreeMaterial( owner );
		expect( upload.Materials.Count ).toBe( 0 );
		expect( upload.Materials.Get( index ) ).toBeNull();
	} );

	it.each( [ "storage", "texture" ] as const )( "retains %s material indices through growth, compaction, colour and compatibility ownership", kind => {
		const upload = new GpuInstanceUpload( kind );
		const material = new MeshLambertMaterial(),
			otherMaterial = new MeshLambertMaterial();
		const make = ( legacy: boolean, m = material ) => new CsInstances( new Scene(), new BoxGeometry(), m, 1, legacy ? upload.Pooled : upload, null, !legacy );
		const main = make( false ),
			legacy = make( true ),
			other = make( false, otherMaterial );
		const index = main.MaterialIndex;
		const read = ( slot: number ) => upload.Table.Data[slot * GpuInstanceFloats + 36];

		expect( legacy.MaterialIndex ).toBe( index ); expect( other.MaterialIndex ).not.toBe( index );
		main.Add( 1, [ 1, 0, 0, 0, 0, 0, 1 ], [ 1, 0, 0 ], 23 );
		legacy.Add( 2, [ 2, 0, 0, 0, 0, 0, 1 ], [ 0, 1, 0 ] );
		other.Add( 3, [ 3, 0, 0, 0, 0, 0, 1 ], [ 0, 0, 1 ], 3 );
		main.Flush(); legacy.Flush(); other.Flush(); upload.AdvanceFrame();
		main.Add( 4, [ 4, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ], 130 );
		main.SetColor( 0, [ 0, 1, 1 ] ); main.SetPose( 0, 7, 0, 0, 0, 0, 0, 1 ); main.Flush();
		expect( read( 23 ) ).toBe( index ); expect( read( 130 ) ).toBe( index );
		expect( read( 3 ) ).toBe( other.MaterialIndex );
		expect( upload.Pooled.Table.Data[36] ).toBe( index );
		main.Remove( 0 ); main.Flush(); main.Dispose(); main.Dispose();
		expect( upload.Materials.Get( index ) ).toBe( material );
		upload.Dispose();
		expect( upload.Materials.Count ).toBe( 0 );
		legacy.Dispose(); other.Dispose();
	} );

	it( "uses zero only when a pool has no GPU upload", () => {
		const pool = new CsInstances( new Scene(), new BoxGeometry(), new MeshLambertMaterial() );

		expect( pool.MaterialIndex ).toBe( 0 ); pool.Dispose();
	} );
	it( "writes a nonzero material identity instead of a constant placeholder", () => {
		const upload = new GpuInstanceUpload( "storage" );
		const material = new MeshLambertMaterial();
		const pool = new CsInstances( new Scene(), new BoxGeometry(), material, 1, upload, null, true );

		pool.Add( 1, [ 1, 0, 0, 0, 0, 0, 1 ], [ 1, 0, 0 ], 3 );
		pool.Flush();
		expect( upload.Table.Data[3 * GpuInstanceFloats + 36] ).toBeGreaterThan( 0 );
		pool.Dispose(); upload.Dispose();
	} );
} );
