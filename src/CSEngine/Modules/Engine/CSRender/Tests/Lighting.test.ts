/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { Lighting, PointLight, SpotLight, Vector3 } from "three/webgpu";
import { ClusteredLighting } from "three/addons/lighting/ClusteredLighting.js";
import { CsRenderer, CsScene, MaxForwardLights, type RendererLike } from "../Source/Index";

/** three.js's renderer stood in for: what lighting system it was given. */
function Three() {
	return {
		init: vi.fn( async () => undefined ), setPixelRatio: vi.fn(), setSize: vi.fn(), render: vi.fn(),
		compileAsync: vi.fn( async () => undefined ), dispose: vi.fn(),
		shadowMap: { enabled: false }, info: { render: { drawCalls: 0, triangles: 0 } }, backend: {},
		lighting: null as unknown,
	};
}

const Canvas = { getContext: () => ( {} ) } as unknown as OffscreenCanvas;

describe( "the scene's point and spot lights as entities", () => {
	it( "where an entity is (a spot shining along its forward), shown or hidden, of a colour", () => {
		const scene = new CsScene();

		scene.Lights.Add( 1, { Kind: "Point", Position: [ 0, 0, 0 ] } );
		scene.Lights.Add( 2, { Kind: "Spot", Position: [ 0, 0, 0 ], Direction: [ 0, -1, 0 ], Angle: 0.5 } );
		scene.Lights.SetPose( 1, [ 1, 2, 3, 0, 0, 0, 1 ] );
		// a quarter turn about x: forward (-z) to down
		scene.Lights.SetPose( 2, [ 4, 5, 6, -Math.SQRT1_2, 0, 0, Math.SQRT1_2 ] );
		scene.Lights.SetPose( 9, [ 0, 0, 0, 0, 0, 0, 1 ] );
		const [ point ] = scene.Lights.Points;
		const spot = scene.Scene.children.find( ( c ) => c instanceof SpotLight ) as SpotLight;

		expect( point!.position.toArray() ).toEqual( [ 1, 2, 3 ] );
		expect( spot.position.toArray() ).toEqual( [ 4, 5, 6 ] );
		expect( spot.target.position.y ).toBeCloseTo( 4 );
		scene.Lights.SetColor( 1, [ 1, 0, 0 ] );
		expect( point!.color.toArray().map( ( c ) => Math.round( c * 100 ) / 100 ) ).toEqual( [ 1, 0, 0 ] );
		scene.Lights.SetVisible( 1, false );
		scene.Lights.SetVisible( 9, false );
		expect( [ point!.visible, scene.Lights.LocalShown ] ).toEqual( [ false, 1 ] );
		// hidden by its entity: Select never shows it
		scene.Lights.Select( new Vector3(), null );
		expect( point!.visible ).toBe( false );
		scene.Lights.SetVisible( 1, true );
		expect( scene.Lights.LocalShown ).toBe( 2 );
		scene.Lights.Remove( 1 );
		expect( scene.Lights.LocalShown ).toBe( 1 );
	} );

	it( "Forward draws the MaxForwardLights most significant: the nearest and brightest, none past its range", () => {
		const scene = new CsScene();
		const eye = new Vector3( 0, 0, 0 );

		for ( let i = 0; i < MaxForwardLights + 3; i++ ) {
			scene.Lights.Add( i, { Kind: "Point", Position: [ i * 10 + 1, 0, 0 ], Intensity: 10 } );
		}
		// the nearest one, out of its range
		scene.Lights.Add( 100, { Kind: "Point", Position: [ 0.5, 0, 0 ], Intensity: 10, Range: 0.1 } );
		scene.Lights.Select( eye, MaxForwardLights );
		const shown = scene.Lights.Points.filter( ( light ) => light.visible );

		expect( shown ).toHaveLength( MaxForwardLights );
		expect( shown.map( ( light ) => light.position.x ) ).toEqual( Array.from( { length: MaxForwardLights }, ( _, i ) => i * 10 + 1 ) );
		// all, when there are no more than it draws
		scene.Lights.Select( eye, 100 );
		expect( scene.Lights.Points.every( ( light: PointLight ) => light.visible ) ).toBe( true );
	} );
} );

describe( "Forward and Forward+", () => {
	it( "a mode asked for: three.js's lighting system for it; on WebGL1 Forward always", async () => {
		const three = Three();
		const renderer = await CsRenderer.Create( Canvas, { Backend: "webgl2", Lighting: "ForwardPlus", Make: () => three as unknown as RendererLike } );

		expect( [ renderer.Lighting, three.lighting instanceof ClusteredLighting ] ).toEqual( [ "ForwardPlus", true ] );
		const clustered = three.lighting;

		// the same mode again: the same system (no materials built again)
		renderer.SetLighting( "ForwardPlus" );
		expect( three.lighting ).toBe( clustered );
		renderer.SetLighting( "Forward" );
		expect( [ renderer.Lighting, three.lighting instanceof ClusteredLighting, three.lighting instanceof Lighting ] ).toEqual( [ "Forward", false, true ] );
		const gl1Context = { getExtension: ( name: string ) => ( { name } ), getSupportedExtensions: () => [] };
		const gl1Canvas = { getContext: ( version: string ) => ( version === "webgl" ? gl1Context : null ) } as unknown as OffscreenCanvas;
		const gl1 = await CsRenderer.Create( gl1Canvas, { Backend: "webgl1", Lighting: "ForwardPlus", Make: () => Three() as unknown as RendererLike } );

		expect( gl1.Lighting ).toBe( "Forward" );
	} );

	it( "Auto: Forward+ past MaxForwardLights shown, Forward again at half as many; Forward draws only the most significant", async () => {
		const three = Three();
		const renderer = await CsRenderer.Create( Canvas, { Backend: "webgl2", Make: () => three as unknown as RendererLike } );
		const scene = new CsScene();

		expect( renderer.Lighting ).toBe( "Forward" );
		for ( let i = 0; i <= MaxForwardLights; i++ ) {
			scene.Lights.Add( i, { Kind: "Point", Position: [ i, 0, 0 ] } );
		}
		renderer.Render( scene );
		expect( renderer.Lighting ).toBe( "ForwardPlus" );
		// Forward+: every light drawn
		expect( scene.Lights.Points.every( ( light ) => light.visible ) ).toBe( true );
		// more than half as many: still Forward+
		for ( let i = MaxForwardLights / 2 + 1; i <= MaxForwardLights; i++ ) {
			scene.Lights.Remove( i );
		}
		renderer.Render( scene );
		expect( renderer.Lighting ).toBe( "ForwardPlus" );
		scene.Lights.Remove( 0 );
		renderer.Render( scene );
		expect( renderer.Lighting ).toBe( "Forward" );
		// a mode asked for: Auto no more
		renderer.SetLighting( "Forward" );
		for ( let i = 20; i < 40; i++ ) {
			scene.Lights.Add( i, { Kind: "Point", Position: [ i, 0, 0 ] } );
		}
		renderer.Render( scene );
		expect( renderer.Lighting ).toBe( "Forward" );
		expect( scene.Lights.Points.filter( ( light ) => light.visible ) ).toHaveLength( MaxForwardLights );
	} );
} );
