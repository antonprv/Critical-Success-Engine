// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	default as BindingUtils,
// @ts-expect-error Runtime fork utility has no DefinitelyTyped declaration.
} from "../Vendor/three/src/renderers/webgpu/utils/WebGPUBindingUtils.js";
import {
	default as AttributeUtils,
// @ts-expect-error Runtime fork utility has no DefinitelyTyped declaration.
} from "../Vendor/three/src/renderers/webgpu/utils/WebGPUAttributeUtils.js";
import {
	default as TextureUtils,
// @ts-expect-error Runtime fork utility has no DefinitelyTyped declaration.
} from "../Vendor/three/src/renderers/webgpu/utils/WebGPUTextureUtils.js";
import {
	default as TexturePassUtils,
// @ts-expect-error Runtime fork utility has no DefinitelyTyped declaration.
} from "../Vendor/three/src/renderers/webgpu/utils/WebGPUTexturePassUtils.js";
import {
	beginBatch, endBatch, submit,
} from "../Vendor/three/src/renderers/webgpu/utils/WebGPUCommands.js";

beforeEach( () => {
	vi.stubGlobal( "GPUBufferUsage", { COPY_DST: 1, MAP_READ: 2, UNIFORM: 4 } );
	vi.stubGlobal( "GPUTextureUsage", {
		RENDER_ATTACHMENT: 1, TEXTURE_BINDING: 2,
	} );
	vi.stubGlobal( "GPUMapMode", { READ: 1 } );
} );

afterEach( () => vi.unstubAllGlobals() );

function Queue( events: string[] ) {
	return {
		submit: ( commands: number[] ) => {
			events.push( `submit:${ commands.join( "," ) }` );
		},
		writeBuffer: () => events.push( "writeBuffer" ),
		writeTexture: () => events.push( "writeTexture" ),
	};
}

describe( "the fork's real WebGPU queue and lifetime barriers", () => {
	it( "submits older draws before binding and texture uploads", () => {
		const events: string[] = [];
		const device = { queue: Queue( events ) };
		const bindings = new BindingUtils( {
			device, get: () => ( { buffer: {} } ),
		} );
		const textures = new TextureUtils( { device } );

		beginBatch( device );
		submit( device, 1 );
		bindings.updateBinding( {
			buffer: new Float32Array( 4 ), updateRanges: [],
		} );
		submit( device, 2 );
		textures._copyBufferToTexture(
			{ data: new Uint8Array( 4 ), width: 1, height: 1 },
			{}, { format: "rgba8unorm" }, 0, false,
		);
		endBatch( device );
		expect( events ).toEqual( [
			"submit:1", "writeBuffer", "submit:2", "writeTexture",
		] );
	} );

	it( "submits commands before attribute destruction", () => {
		const events: string[] = [];
		const device = { queue: Queue( events ) };
		const attributes = new AttributeUtils( {
			device,
			getBufferAttribute: ( attribute: object ) => attribute,
			get: () => ( { buffer: {
				destroy: () => events.push( "destroy" ),
			} } ),
			delete: () => events.push( "delete" ),
		} );

		beginBatch( device );
		submit( device, 1 );
		attributes.destroyAttribute( {} );
		endBatch( device );
		expect( events ).toEqual( ["submit:1", "destroy", "delete"] );
	} );

	it(
		"submits a readback before mapAsync and releases the temporary buffer",
		async () => {
			const events: string[] = [];
			const device = {
				queue: Queue( events ),
				createBuffer: () => ( {
					mapAsync: async () => events.push( "mapAsync" ),
					getMappedRange: () => Uint8Array.of( 1, 2, 3, 4 ).buffer,
					destroy: () => events.push( "destroy" ),
				} ),
				createCommandEncoder: () => ( {
					copyBufferToBuffer: vi.fn(), finish: () => 2,
				} ),
			};
			const attributes = new AttributeUtils( {
				device,
				getBufferAttribute: ( attribute: object ) => attribute,
				get: () => ( { buffer: { size: 4 } } ),
			} );

			beginBatch( device );
			submit( device, 1 );
			const pending = attributes.getArrayBufferAsync(
				{ name: "values" },
			);
			endBatch( device ); // no scope survives the asynchronous map
			expect( events ).toEqual( ["submit:1,2", "mapAsync"] );
			expect( new Uint8Array( await pending ) ).toEqual(
				Uint8Array.of( 1, 2, 3, 4 ),
			);
			expect( events ).toEqual( ["submit:1,2", "mapAsync", "destroy"] );
		},
	);

	it( "submits flip passes before destroying their temporary texture", () => {
		const events: string[] = [];
		const device = {
			queue: Queue( events ),
			createSampler: () => ( {} ),
			createShaderModule: () => ( {} ),
			createBuffer: () => ( {} ),
			createTexture: () => ( {
				createView: () => ( {} ),
				destroy: () => events.push( "destroy:temp" ),
			} ),
			createRenderPipeline: () => ( {
				getBindGroupLayout: () => ( {} ),
			} ),
			createBindGroup: () => ( {} ),
			createCommandEncoder: () => ( {
				finish: () => 2,
				beginRenderPass: () => ( {
					setPipeline: vi.fn(), setBindGroup: vi.fn(),
					draw: vi.fn(), end: vi.fn(),
				} ),
			} ),
		};
		const passes = new TexturePassUtils( device );

		events.length = 0; // constructor initializes its own flip uniform
		beginBatch( device );
		submit( device, 1 );
		passes.flipY( { createView: () => ( {} ) }, {
			format: "rgba8unorm", size: { width: 1, height: 1 },
		} );
		endBatch( device );
		expect( events ).toEqual( ["submit:1,2", "destroy:temp"] );
	} );
} );
