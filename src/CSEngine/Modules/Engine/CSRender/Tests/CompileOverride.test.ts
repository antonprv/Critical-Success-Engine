// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";

type State = Record<string, unknown>;
const url = new URL(
	"../Vendor/three/src/renderers/common/Renderer.js", import.meta.url,
).href;
const { default: Renderer } = await import( /* @vite-ignore */ url ) as {
	default: { prototype: {
		_createObjectPipeline( ...args: unknown[] ): void;
		_beginPreCompile( state: State ): void;
		_finishPreCompile(): void;
	}; };
};

it(
	"preserves each queued override graph and source across compiler yields",
	() => {
		const source = {};
		const liveSource = {};
		const mask = {};
		const plain = {};
		const material = {
			side: 1, colorNode: mask, depthNode: {}, positionNode: {},
			alphaTest: 0.5, alphaMap: {}, transparent: true,
			displacementMap: {}, displacementScale: 2, displacementBias: 0.2,
		};
		const desired = { ...material };
		const items: State[] = [];
		const liveTarget = {};
		const shadowTarget = {};
		let target: object = liveTarget;
		const fake = {
			getRenderTarget: () => target,
			setRenderTarget: ( value: object ) => ( target = value ),
			_compilationPromises: items,
			_currentSourceMaterial: source,
			_currentRenderContext: {},
			_callDepth: 0,
			_precompilationState: null as State | null,
		};

		Renderer.prototype._createObjectPipeline.call( fake,
			{}, material, {}, {}, {}, null, null, null,
		);
		const secondSource = {};

		fake._currentSourceMaterial = secondSource;
		material.colorNode = {};
		material.alphaTest = 0.3;
		const second = { ...material };

		Renderer.prototype._createObjectPipeline.call( fake,
			{}, material, {}, {}, {}, null, null, null,
		);
		material.colorNode = plain;
		material.side = 2;
		material.alphaTest = 0;
		const live = { ...material };

		fake._currentSourceMaterial = liveSource;
		const state = {
			useFrameBufferTarget: false,
			renderTarget: shadowTarget,
			item: items[0],
		};

		Renderer.prototype._beginPreCompile.call( fake, state );
		expect( material ).toEqual( desired );
		expect( fake._currentSourceMaterial ).toBe( source );
		expect( target ).toBe( shadowTarget );
		Renderer.prototype._finishPreCompile.call( fake );
		expect( material ).toEqual( live );
		expect( fake._currentSourceMaterial ).toBe( liveSource );
		expect( fake._callDepth ).toBe( 0 );
		expect( target ).toBe( liveTarget );
		state.item = items[1];
		Renderer.prototype._beginPreCompile.call( fake, state );
		expect( material ).toEqual( second );
		expect( fake._currentSourceMaterial ).toBe( secondSource );
		Renderer.prototype._finishPreCompile.call( fake );
		expect( material ).toEqual( live );
		expect( fake._currentSourceMaterial ).toBe( liveSource );
	},
);
