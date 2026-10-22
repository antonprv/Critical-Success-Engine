/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { CsScene, GenerateGlsl } from "@cse/render";
import { CsSdfRaymarchLayer, CsSdfRenderReceiver, SdfLighting, SdfNodes } from "../Source/Csr/Index";

/** A volume of 2 x 2 x 2 texels over (-1..1)^3, far from any surface. */
const Volume = () => ( {
	Data: new Uint8Array( 8 * 4 ).fill( 255 ),
	Resolution: [ 2, 2, 2 ] as [ number, number, number ],
	Min: [ -1, -1, -1 ] as [ number, number, number ],
	Spacing: 1,
	Range: 2,
} );

describe( "tier B on CSRender", () => {
	it( "a box round the volume, shown once there is one; drawn instead of the hulls; gone with the scene", () => {
		const scene = new CsScene();
		const receiver = new CsSdfRenderReceiver( scene, { Tier: "March" } );

		receiver.Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: true } } );
		expect( receiver.Proxies ).toBeNull();
		const march = receiver.March!;

		scene.BeforeRender.forEach( ( before ) => before() );
		expect( march.Mesh.visible ).toBe( false );
		receiver.Handle( { Type: "volume", Epoch: 1, Volume: Volume() } );
		scene.BeforeRender.forEach( ( before ) => before() );
		expect( march.Mesh.visible ).toBe( true );
		expect( march.Mesh.scale.toArray() ).toEqual( [ 2, 2, 2 ] );
		expect( march.Mesh.position.toArray() ).toEqual( [ 0, 0, 0 ] );
		// lit by the sky and the sun, in the sun's shadow maps, at the march's point
		const shader = GenerateGlsl( march.Mesh, scene.Scene, scene.Camera, { Shadows: true } );

		expect( shader.Fragment ).toMatch( /cseSdfShape/ );
		expect( shader.Fragment ).toMatch( /gl_FragDepth/ );
		receiver.Handle( { Type: "begin", Epoch: 2, Settings: null } );
		expect( [ receiver.March, scene.Scene.children.includes( march.Mesh ) ] ).toEqual( [ null, false ] );
		receiver.Dispose();
	} );

	it( "on its own: lit by every light of the scene when none are given", () => {
		const scene = new CsScene();
		const layer = new CsSdfRaymarchLayer( scene.Scene, new SdfNodes(), new SdfLighting() );

		expect( GenerateGlsl( layer.Mesh, scene.Scene, scene.Camera ).Fragment ).toMatch( /discard/ );
		layer.Dispose();
		expect( scene.Scene.children.includes( layer.Mesh ) ).toBe( false );
	} );

	it( "the hulls take the meshes' shadows too", () => {
		const scene = new CsScene();
		const receiver = new CsSdfRenderReceiver( scene );

		receiver.Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: true } } );
		const hulls = receiver.Proxies!.Mesh;

		expect( hulls.receiveShadow ).toBe( true );
		expect( GenerateGlsl( hulls, scene.Scene, scene.Camera, { Shadows: true } ).Fragment ).toMatch( /cseSdfShape/ );
		receiver.Dispose();
	} );
} );
