// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";

interface RenderObject {
	object: object;
	material: object;
	geometry: object;
	clippingContextCacheKey: string;
	getNodeBuilderState(): { vertexShader: string; fragmentShader: string; };
}

const location = new URL(
	"../Vendor/three/src/renderers/", import.meta.url,
);
const backendUrl = new URL( "webgpu/WebGPUBackend.js", location ).href;
const pipelinesUrl = new URL( "common/Pipelines.js", location ).href;
const { default: Backend } = await import( /* @vite-ignore */ backendUrl ) as {
	default: {
		prototype: { getRenderCacheKey( object: RenderObject ): string; };
	};
};
const {
	default: Pipelines,
} = await import( /* @vite-ignore */ pipelinesUrl ) as {
	default: new ( ...args: unknown[] ) => {
		_needsRenderUpdate(): boolean;
		getForRender( object: RenderObject ): object;
	};
};

describe( "WebGPU pipeline identity", () => {
	it(
		"reuses identical shader stages across output colour spaces and "
			+ "separates real state changes",
		() => {
			let space = "srgb-linear";
			let format = "rgba16float";
			let layout = "12,vertex,0,0,float32x3";
			let created = 0;
			const backend = {
				utils: {
					getSampleCountRenderContext: () => 1,
					getCurrentColorSpace: () => space,
					getCurrentColorFormat: () => format,
					getCurrentDepthStencilFormat: () => "depth24plus",
					getPrimitiveTopology: () => "triangle-list",
					getStripIndexFormat: () => undefined,
				},
				attributeUtils: { getVertexBufferLayoutCacheKey: () => layout },
				getRenderCacheKey( object: RenderObject ): string {
					return Backend.prototype.getRenderCacheKey.call(
						this,
						object,
					);
				},
				createProgram: () => undefined,
				createRenderPipeline: () => ( created++ ),
			};
			const registry = new Pipelines(
				backend,
				{},
				{ createProgram: () => undefined },
			);
			const object = (
				fragmentShader = "fragment linear",
			): RenderObject => ( {
				object: {}, material: {}, geometry: {},
				clippingContextCacheKey: "",
				getNodeBuilderState: () => ( {
					vertexShader: "vertex",
					fragmentShader,
				} ),
			} );

			registry._needsRenderUpdate = () => true;
			const first = registry.getForRender( object() );

			space = "";
			expect( registry.getForRender( object() ) ).toBe( first );
			expect( created ).toBe( 1 );
			// A real output conversion changes WGSL and remains a different
			// PSO.
			expect(
				registry.getForRender( object( "fragment srgb conversion" ) ),
			).not.toBe( first );
			format = "rgba8unorm";
			expect( registry.getForRender( object() ) ).not.toBe( first );
			format = "rgba16float";
			layout = "16,vertex,0,0,float32x4";
			expect( registry.getForRender( object() ) ).not.toBe( first );
			expect( created ).toBe( 4 );
		},
	);
} );
