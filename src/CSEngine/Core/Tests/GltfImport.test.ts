// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import {
	InspectModelImport,
	ValidateModelImport,
} from "../Source/Engine/Projects/GltfImport";

const encode = ( value: unknown ) => new TextEncoder().encode(
	JSON.stringify( value ),
);
describe( "model import validation", () => {
	it(
		"collects distinct relative buffer and texture dependencies safely",
		() => {
			const document = ( uri: string ) => encode(
				{
					asset: { version: "2.0" },
					buffers: [{ uri: "model.bin" }],
					images: [{ uri }, { uri }],
				},
			);
			expect(
				InspectModelImport(
					"model.gltf",
					document( "textures/base%20color.png" ),
				),
			)
				.toEqual(
					{ Dependencies: ["model.bin", "textures/base color.png"] },
				);
			for ( const uri of [
				"../outside.png",
				"%2e%2e/outside.png",
				"/absolute.png",
				"https://example/a.png",
				"a\\b.png",
				"x%252e.png",
				"bad%ZZ",
			] ) {
				expect( InspectModelImport( "model.gltf", document( uri ) ) )
					.toHaveProperty( "Error" );
			}
		},
	);
	it(
		"accepts embedded glTF and rejects missing, external or malformed data",
		() => {
			expect(
				ValidateModelImport(
					"model.gltf",
					encode(
						{
							asset: { version: "2.0" },
							buffers: [
								{
									uri: "data:;base64,AA==",
								},
							],
						},
					),
				),
			).toBeNull();
			expect(
				ValidateModelImport(
					"model.gltf",
					encode(
						{
							asset: { version: "2.0" },
							images: [{ uri: "texture.png" }],
						},
					),
				),
			).toContain( "self-contained" );
			expect(
				ValidateModelImport(
					"model.gltf",
					encode( { asset: { version: "1.0" } } ),
				),
			).toContain( "2.0" );
			expect(
				ValidateModelImport( "model.gltf", new Uint8Array( [255] ) ),
			)
				.toContain( "invalid" );
			expect( ValidateModelImport( "../model.gltf", encode( {} ) ) )
				.toContain( "Choose" );
			for ( const name of [
				".gltf",
				"NUL.glb",
				"a%20b.gltf",
				"a#b.glb",
			] ) {
				expect( ValidateModelImport( name, encode( {} ) ) )
					.toContain( "supported name" );
			}
		},
	);
	it( "checks GLB header and embedded JSON", () => {
		const json = encode( { asset: { version: "2.0" } } );
		const paddedLength = Math.ceil( json.length / 4 ) * 4;
		const bytes = new Uint8Array( 20 + paddedLength );
		const view = new DataView( bytes.buffer );
		view.setUint32( 0, 0x46546c67, true ); view.setUint32( 4, 2, true );
		view.setUint32( 8, bytes.length, true );
		view.setUint32( 12, paddedLength, true );
		view.setUint32( 16, 0x4e4f534a, true ); bytes.fill( 0x20, 20 );
		bytes.set( json, 20 );
		expect( ValidateModelImport( "model.glb", bytes ) ).toBeNull();
		view.setUint32( 8, bytes.length + 1, true );
		expect( ValidateModelImport( "model.glb", bytes ) )
			.toContain( "invalid" );
		const withImage = encode(
			{ asset: { version: "2.0" }, images: [{ uri: "textures/a.png" }] },
		);
		const length = Math.ceil( withImage.length / 4 ) * 4,
			external = new Uint8Array( 20 + length ),
			header = new DataView( external.buffer );
		header.setUint32( 0, 0x46546c67, true ); header.setUint32( 4, 2, true );
		header.setUint32( 8, external.length, true );
		header.setUint32( 12, length, true );
		header.setUint32( 16, 0x4e4f534a, true ); external.fill( 0x20, 20 );
		external.set( withImage, 20 );
		expect( InspectModelImport( "model.glb", external ) )
			.toEqual( { Dependencies: ["textures/a.png"] } );
	} );
	it( "rejects incomplete or malformed GLB chunks", () => {
		const json = encode( { asset: { version: "2.0" } } );
		const length = Math.ceil( json.length / 4 ) * 4;
		const headerSize = 20 + length;
		const make = ( trailing: number ) => {
			const bytes = new Uint8Array( headerSize + trailing );
			const view = new DataView( bytes.buffer );
			view.setUint32( 0, 0x46546c67, true );
			view.setUint32( 4, 2, true );
			view.setUint32( 8, bytes.length, true );
			view.setUint32( 12, length, true );
			view.setUint32( 16, 0x4e4f534a, true );
			bytes.fill( 0x20, 20, headerSize );
			bytes.set( json, 20 );
			return { bytes, view };
		};
		expect( ValidateModelImport( "model.glb", new Uint8Array( 4 ) ) )
			.toContain( "incomplete" );
		for ( const [offset, value] of [
			[0, 1],
			[4, 1],
			[12, 3],
			[12, length + 12],
			[16, 0],
		] as const ) {
			const { bytes, view } = make( 0 );
			view.setUint32( offset, value, true );
			expect( ValidateModelImport( "model.glb", bytes ) )
				.toContain( "invalid" );
		}
		expect( ValidateModelImport( "model.glb", make( 4 ).bytes ) )
			.toContain( "invalid" );
		for ( const trailingLength of [1, 8] ) {
			const { bytes, view } = make( 12 );
			view.setUint32( headerSize, trailingLength, true );
			expect( ValidateModelImport( "model.glb", bytes ) )
				.toContain( "invalid" );
		}
		const { bytes, view } = make( 12 );
		view.setUint32( headerSize, 4, true );
		expect( ValidateModelImport( "model.glb", bytes ) ).toBeNull();
	} );
	it(
		"validates glTF resource lists and allows embedded resource "
			+ "descriptors",
		() => {
			const asset = { version: "2.0" };

			for ( const buffers of [{}, [null], [0], [[]], [{ uri: 2 }]] ) {
				expect(
					InspectModelImport(
						"model.gltf",
						encode( { asset, buffers } ),
					),
				)
					.toHaveProperty( "Error" );
			}
			expect(
				InspectModelImport(
					"model.gltf",
					encode( { asset, images: [{ bufferView: 0 }] } ),
				),
			).toEqual( { Dependencies: [] } );
			expect(
				InspectModelImport(
					"model.gltf",
					encode( { asset, images: [{ uri: "" }] } ),
				),
			).toHaveProperty( "Error" );
		},
	);
} );
