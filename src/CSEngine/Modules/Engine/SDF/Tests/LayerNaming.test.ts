// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import * as Sdf from "../Source/Index";
import * as Baked from "../Source/Bake/SdfBakedLayer";
import * as Sparse from "../Source/Bake/SdfSparseLayer";
import * as Dynamic from "../Source/Edits/SdfDynamicEdits";
import * as History from "../Source/Engine/SdfDynamicHistory";
import * as Chunks from "../Source/Mesh/MeshChunks";

it.each( [
	[ Baked, "SdfBakedLayer", "CSSdfBakedLayer" ],
	[ Sparse, "SdfSparseLayer", "CSSdfSparseLayer" ],
	[ Dynamic, "SdfDynamicEdits", "CSSdfDynamicEdits" ],
	[ Chunks, "SdfMeshChunks", "CSSdfMeshChunks" ],
] as const )( "preserves direct and barrel identity for %s %s",
	( api, legacy, canonical ) => {
		const previous = Reflect.get( api, legacy );
		expect( previous.name ).toBe( canonical );
		expect( Reflect.get( api, canonical ) ).toBe( previous );
		expect( Reflect.get( Sdf, legacy ) ).toBe( previous );
		expect( Reflect.get( Sdf, canonical ) ).toBe( previous );
	},
);

it(
	"keeps the internal history constructor alias without exposing it in the "
		+ "barrel",
	() => {
		expect( History.SdfDynamicHistory.name ).toBe( "CSSdfDynamicHistory" );
		expect( Reflect.get( History, "CSSdfDynamicHistory" ) )
			.toBe( History.SdfDynamicHistory );
		expect( Reflect.has( Sdf, "CSSdfDynamicHistory" ) ).toBe( false );
	},
);

it(
	"restores canonical baked and sparse layers with unchanged binary bytes",
	() => {
		const field = new Sdf.CSSdfField(
			new Sdf.CSSdfEditList(), new Sdf.GroundPlane( 0, 3 ),
		);
		const baked = Sdf.SdfBakedLayer.Bake( field, {
			Bounds: Sdf.CreateAabb( -2, -2, -2, 2, 2, 2 ), Spacing: 0.5,
		} );
		const sparse = new Sdf.SdfSparseLayer(
			{ Kind: "Ground", MaterialId: 3 }, 0.5,
		);

		for ( const [layer, canonical] of [
			[ baked, "CSSdfBakedLayer" ],
			[ sparse, "CSSdfSparseLayer" ],
		] as const ) {
			const bytes = layer.Serialize();
			const replica = Sdf.CSSdfWorld.FromBase( bytes, {} ).Base;

			expect( replica.constructor.name ).toBe( canonical );
			expect( replica ).toBeInstanceOf( layer.constructor );
			expect( new Uint8Array( replica.Serialize() ) )
				.toEqual( new Uint8Array( bytes ) );
			expect( replica.Distance( 0, 1, 0 ) )
				.toBe( layer.Distance( 0, 1, 0 ) );
			expect( replica.MaterialId ).toBe( layer.MaterialId );
		}
	},
);

it( "retains packed dynamic edits and discrete collider history", () => {
	const edits = new Sdf.SdfDynamicEdits();
	const history = new History.SdfDynamicHistory();
	const edit = edits.Add( {
		Shape: Sdf.ESdfShape.Sphere,
		Position: [ 2, 3, 4 ],
		Flags: Sdf.ESdfDynamicFlags.Physics,
	} );
	const packed = edits.PackedPhysics();
	const sample = {
		Epoch: 1, Version: 2,
		Ids: new Uint32Array( [edit.Id] ), Data: packed,
	};

	expect( edits.constructor.name ).toBe( "CSSdfDynamicEdits" );
	expect( history.constructor.name ).toBe( "CSSdfDynamicHistory" );
	expect( history.Record( 10, 1, sample, 1 ) ).toBe( true );
	expect( history.At( 1, 9 ) ).toBeNull();
	expect( history.At( 1, 10 ) ).toEqual( sample );
	expect( history.At( 1, 10 )!.Data ).not.toBe( packed );
	expect( history.Record( 10, 1, sample, 1 ) ).toBe( false );
	const copy = new Sdf.SdfDynamicEdits();

	copy.Load( packed );
	expect( copy.Packed() ).toEqual( packed );
} );
