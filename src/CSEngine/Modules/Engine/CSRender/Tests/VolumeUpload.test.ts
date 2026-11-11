// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { Data3DTexture } from "three/webgpu";
import {
	default as TextureUtils,
// @ts-expect-error Runtime fork utility has no DefinitelyTyped declaration.
} from "../Vendor/three/src/renderers/webgpu/utils/WebGPUTextureUtils.js";
import {
	beginBatch, endBatch, submit,
} from "../Vendor/three/src/renderers/webgpu/utils/WebGPUCommands.js";

type BoxTexture = Data3DTexture & {
	boxUpdates: number[][] | null;
	layerUpdates: Set<number>;
	addBoxUpdate( ...box: number[] ): void;
	addLayerUpdate( z: number ): void;
};

function Fixture() {
	const data = Uint8Array.from(
		{ length: 8 * 6 * 8 * 4 },
		( _, i ) => i % 251,
	);
	const texture = new Data3DTexture( data, 8, 6, 8 ) as BoxTexture;
	const events: string[] = [];
	const writes: Array<{
		Origin: number[]; Size: number[]; Offset: number; Row: number;
		Rows: number; Data: Uint8Array;
	}> = [];
	const queue = {
		submit: () => events.push( "submit" ),
		writeTexture: (
			dest: { origin: { x: number; y: number; z: number; }; },
			source: Uint8Array,
			layout: {
				offset: number;
				bytesPerRow: number;
				rowsPerImage: number;
			},
			size: {
				width: number;
				height: number;
				depthOrArrayLayers: number;
			},
		) => {
			events.push( "write" );
			writes.push( {
				Origin: [ dest.origin.x, dest.origin.y, dest.origin.z ],
				Size: [ size.width, size.height, size.depthOrArrayLayers ],
				Offset: layout.offset, Row: layout.bytesPerRow,
				Rows: layout.rowsPerImage, Data: source,
			} );
		},
	};
	const device = { queue };
	const state: {
		texture: object; textureDescriptorGPU: { format: string; };
		version?: number;
	} = { texture: {}, textureDescriptorGPU: { format: "rgba8unorm" } };
	const utils = new TextureUtils( { device, get: () => state } );
	const update = (): void => utils.updateTexture(
		texture,
		{ image: texture.image },
	);

	return { data, texture, writes, events, device, state, utils, update };
}

describe( "the real WebGPU volume upload path", () => {
	it(
		"initializes the full texture once and merges adjacent XYZ boxes",
		() => {
			const f = Fixture();

			f.texture.addBoxUpdate( 1, 2, 3, 3, 2, 2 );
			f.update();
			expect( f.writes ).toHaveLength( 1 );
			expect( f.writes[0]!.Origin ).toEqual( [ 0, 0, 0 ] );
			expect( f.writes[0]!.Size ).toEqual( [ 8, 6, 8 ] );
			f.writes.length = 0;
			f.events.length = 0;
			f.texture.addBoxUpdate( 1, 2, 3, 3, 2, 2 );
			f.texture.addBoxUpdate( 1, 2, 5, 3, 2, 1 );
			beginBatch( f.device );
			submit( f.device, {} );
			f.update();
			endBatch( f.device );
			expect( f.events ).toEqual( [ "submit", "write" ] );
			expect( f.writes ).toEqual( [ {
				Origin: [ 1, 2, 3 ], Size: [ 3, 2, 3 ],
				Offset: ( 1 + 2 * 8 + 3 * 48 ) * 4,
				Row: 8 * 4, Rows: 6, Data: f.data,
			} ] );
			expect( f.texture.layerUpdates.size ).toBe( 0 );
			expect( f.texture.boxUpdates ).toEqual( [] );
		},
	);

	it(
		"keeps disjoint boxes and coalesces legacy layers without losing marks",
		() => {
			const f = Fixture();

			f.update();
			f.writes.length = 0;
			f.texture.addBoxUpdate( 0, 0, 0, 1, 1, 1 );
			f.texture.addBoxUpdate( 2, 2, 2, 2, 2, 2 );
			f.update();
			expect( f.writes.map( ( w ) => w.Size ) )
				.toEqual( [ [ 1, 1, 1 ], [ 2, 2, 2 ] ] );
			f.writes.length = 0;
			for ( const z of [ 7, 2, 3, 3 ] ) {
				f.texture.addLayerUpdate( z );
			}
			f.update();
			expect( f.writes.map( ( w ) => [ w.Origin, w.Size ] ) )
				.toEqual( [ [ [ 0, 0, 2 ], [ 8, 6, 2 ] ],
					[ [ 0, 0, 7 ], [ 8, 6, 1 ] ] ] );
			f.writes.length = 0;
			for ( let i = 0; i < 66; i++ ) {
				f.texture.addBoxUpdate( 1, 1, 1, 1, 1, 1 );
			}
			expect( f.texture.boxUpdates ).toBeNull();
			f.update();
			expect( f.writes[0]!.Size ).toEqual( [ 8, 6, 1 ] );
			expect( f.texture.boxUpdates ).toEqual( [] );
		},
	);

	it( "preserves the flipped texture path", () => {
		const f = Fixture();

		f.texture.flipY = true;
		f.utils._flipY = vi.fn();
		f.update();
		expect( f.writes ).toHaveLength( 8 );
		expect( f.utils._flipY ).toHaveBeenCalledTimes( 8 );
		f.writes.length = 0;
		f.texture.addBoxUpdate( 1, 1, 2, 1, 1, 2 );
		f.update();
		expect( f.writes ).toHaveLength( 2 );
		expect( f.writes.map( ( w ) => w.Origin[2] ) ).toEqual( [ 2, 3 ] );
		expect( f.texture.boxUpdates ).toEqual( [] );
	} );
} );
