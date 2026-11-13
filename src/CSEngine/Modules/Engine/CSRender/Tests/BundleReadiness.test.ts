/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { BoxGeometry, BundleGroup, Mesh, MeshBasicNodeMaterial, PerspectiveCamera } from "three/webgpu";

type State = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const url = new URL( "../Vendor/three/src/renderers/common/Renderer.js", import.meta.url ).href;
const { default: Renderer } = await import( /* @vite-ignore */ url ) as {
	default: { prototype: {
		_bundleNeedsUpdate( group: State, data: State ): boolean;
		_renderBundle( ...args: unknown[] ): void;
		_renderObjectDirect( ...args: unknown[] ): void;
		_projectObject( ...args: unknown[] ): void;
	}; };
};

describe( "render bundle readiness", () => {
	it( "compiles objects inside cached bundle groups without reusing their draw lists", () => {
		const group = new BundleGroup(),
			mesh = new Mesh( new BoxGeometry(), new MeshBasicNodeMaterial() );
		mesh.frustumCulled = false; group.add( mesh );
		const objects: unknown[] = [],
			bundles: unknown[] = [];
		const list = { push: ( object: unknown ) => objects.push( object ), pushBundle: ( bundle: unknown ) => bundles.push( bundle ) };
		const renderer: State = {
			backend: { beginBundle: () => {
			}, get: () => ( { bundleGPU: {}, version: group.version } ) },
			_compilationPromises: [], sortObjects: false,
			_renderLists: { get: () => list }, _bundles: { get: () => ( {} ) },
			_bundleNeedsUpdate: Renderer.prototype._bundleNeedsUpdate,
			_projectObject: Renderer.prototype._projectObject,
		};
		Renderer.prototype._projectObject.call( renderer, group, new PerspectiveCamera(), 0, list, {} );
		expect( objects ).toEqual( [ mesh ] ); expect( bundles ).toEqual( [] );
	} );
	it( "does not reuse commands for a dynamic group or an incomplete compile", () => {
		const group = { static: true, version: 2 },
			data: State = { bundleGPU: {}, version: 2, incomplete: false };
		const needs = () => Renderer.prototype._bundleNeedsUpdate( group, data );
		expect( needs() ).toBe( false ); group.static = false; expect( needs() ).toBe( true );
		group.static = true; data.incomplete = true; expect( needs() ).toBe( true );
		data.incomplete = false; group.version++; expect( needs() ).toBe( true );
		data.version = group.version; delete data.bundleGPU; expect( needs() ).toBe( true );
	} );

	it( "retries a skipped pipeline and caches the bundle only after its draw is encoded", () => {
		const group = { static: true, version: 0 },
			data: State = { renderObjects: [] },
			bundle = { bundleGroup: group };
		const object = { geometry: { drawRange: {} } },
			renderObject: State = {};
		let ready = false,
			draws = 0,
			recordings = 0;
		const renderer: State = {
			backend: { get: () => data, beginBundle: () => recordings++, finishBundle: () => {
				data.bundleGPU = {};
			}, addBundle: () => {
			}, draw: () => draws++ },
			_bundles: { get: () => bundle }, _currentRenderContext: {}, _currentRenderBundle: null,
			_objects: { get: () => renderObject }, _nodes: { needsRefresh: () => 0 },
			_pipelines: { updateForRender: () => {
			}, isReady: () => ready },
			_bundleNeedsUpdate: Renderer.prototype._bundleNeedsUpdate,
			opaque: true, transparent: false,
			_renderObjects: () => Renderer.prototype._renderObjectDirect.call( renderer, object, {}, {}, {}, {}, null, null ),
		};
		const draw = () => Renderer.prototype._renderBundle.call( renderer, { bundleGroup: group, camera: {}, renderList: { opaque: [ object ], transparent: [], transparentDoublePass: [] } }, {}, {} );
		draw(); expect( draws ).toBe( 0 ); expect( data.incomplete ).toBe( true );
		ready = true; draw(); expect( draws ).toBe( 1 ); expect( data.incomplete ).toBe( false );
		draw(); expect( recordings ).toBe( 2 ); expect( draws ).toBe( 1 );
	} );
} );
