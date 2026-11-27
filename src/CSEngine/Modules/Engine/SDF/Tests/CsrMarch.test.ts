/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { Mesh, type Scene } from "three/webgpu";
import { CsScene, GenerateGlsl, GenerateWgsl } from "@cse/render";
import { CsSdfProxies, CsSdfRaymarchLayer, CsSdfRenderReceiver, SdfLighting, SdfNodes } from "../Source/Csr/Index";
import { SdfDynamicEdits, ReorientDynamicPoses } from "../Source/Edits/SdfDynamicEdits";
import { ESdfShape } from "../Source/Edits/SdfEdit";

/** A volume of 2 x 2 x 2 texels over (-1..1)^3, far from any surface. */
const Volume = () => ( {
	Data: new Uint8Array( 8 * 4 ).fill( 255 ),
	Resolution: [ 2, 2, 2 ] as [ number, number, number ],
	Min: [ -1, -1, -1 ] as [ number, number, number ],
	Spacing: 1,
	Range: 2,
} );

describe( "tier B on CSRender", () => {
	it( "clips Blender rays to the rotated volume and places hulls in the same world", () => {
		const scene = new CsScene( { Basis: "blender" } );
		const nodes = new SdfNodes( "blender" );
		nodes.SetVolume( { ...Volume(), Min: [2, 4, 6], Resolution: [2, 3, 4], Data: new Uint8Array( 96 ).fill( 255 ) } );
		const layer = new CsSdfRaymarchLayer( scene.Scene, nodes, new SdfLighting() );
		layer.Update();
		expect( layer.Mesh.position.toArray() ).toEqual( [3, -8, 5.5] );
		expect( layer.Mesh.scale.toArray() ).toEqual( [2, 4, 3] );
		expect( Array.from( nodes.WorldBounds( Float64Array.of( 2, 4, 6, 4, 7, 10 ) )! ) )
			.toEqual( [2, -10, 4, 4, -6, 7] );
		const edits = new SdfDynamicEdits();
		edits.Add( { Shape: ESdfShape.Sphere, Position: [3, 5, 8] } );
		const packed = edits.Packed();
		ReorientDynamicPoses( packed, "blender" );
		nodes.SetDynamic( packed );
		const proxies = new CsSdfProxies( scene.Scene, nodes, new SdfLighting() );
		proxies.Update();
		const sphere = proxies.Mesh.geometry.getAttribute( "proxySphere" );
		expect( [sphere.getX( 0 ), sphere.getY( 0 ), sphere.getZ( 0 )] ).toEqual( [3, -8, 5] );
		expect( GenerateGlsl( layer.Mesh, scene.Scene, scene.Camera ).Fragment ).toContain( "cseSdf" );
		expect( GenerateWgsl( layer.Mesh, scene.Scene, scene.Camera ).Fragment ).toContain( "cseSdf" );
		proxies.Dispose();
		layer.Dispose();
		nodes.Dispose();
	} );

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

describe( "the cone march before the frame", () => {
	it( "a texel an eighth of the frame each way, cones a texel and a half wide; drawn only with the box shown", () => {
		const scene = new CsScene();
		const nodes = new SdfNodes();
		const layer = new CsSdfRaymarchLayer( scene.Scene, nodes, new SdfLighting() );
		const Into = vi.fn();
		const draw = { Width: 640, Height: 481, Into };

		layer.Update();
		layer.DrawPasses( draw, scene.Camera );
		expect( Into ).not.toHaveBeenCalled();
		nodes.SetVolume( Volume() );
		layer.Update();
		layer.DrawPasses( draw, scene.Camera );
		expect( [ layer.Cone!.width, layer.Cone!.height ] ).toEqual( [ 80, 61 ] );
		const [ target, coneScene, camera ] = Into.mock.calls[0]! as [ unknown, Scene, unknown ];

		expect( [ target, camera ] ).toEqual( [ layer.Cone, scene.Camera ] );
		const cone = coneScene.children[0] as Mesh;

		expect( cone.matrixWorld.equals( layer.Mesh.matrixWorld ) ).toBe( true );
		// the cone's march, and the frame's from where it stopped
		expect( GenerateGlsl( cone, coneScene, scene.Camera ).Fragment ).toMatch( /gl_FragDepth/ );
		expect( GenerateGlsl( layer.Mesh, scene.Scene, scene.Camera ).Fragment ).toMatch( /texture/ );
		// the light buffer: half the frame each way, after the cones
		const [ light, lightScene ] = Into.mock.calls[1]! as [ unknown, Scene ];

		expect( [ light, layer.Light!.width, layer.Light!.height ] ).toEqual( [ layer.Light, 320, 241 ] );
		expect( GenerateGlsl( lightScene.children[0] as Mesh, lightScene, scene.Camera ).Fragment ).toMatch( /gl_FragDepth/ );
		layer.Dispose();
	} );

	it( "none where float targets aren't (WebGL1): the rays from the box", () => {
		const scene = new CsScene();
		const layer = new CsSdfRaymarchLayer( scene.Scene, new SdfNodes(), new SdfLighting(), undefined, false, false );
		const Into = vi.fn();

		layer.DrawPasses( { Width: 8, Height: 8, Into }, scene.Camera );
		expect( [ layer.Cone, layer.Light, Into.mock.calls.length ] ).toEqual( [ null, null, 0 ] );
		layer.Dispose();
	} );

	it( "the receiver's pass, there while its world is", () => {
		const scene = new CsScene();
		const receiver = new CsSdfRenderReceiver( scene, { Tier: "March" } );
		const Into = vi.fn();

		receiver.Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: false } } );
		receiver.Handle( { Type: "volume", Epoch: 1, Volume: Volume() } );
		scene.BeforeRender.forEach( ( before ) => before() );
		scene.Passes.forEach( ( pass ) => pass( { Width: 64, Height: 64, Into } ) );
		// the cones, then the light buffer
		expect( Into ).toHaveBeenCalledTimes( 2 );
		receiver.Handle( { Type: "begin", Epoch: 2, Settings: null } );
		expect( scene.Passes ).toEqual( [] );
		receiver.Dispose();
	} );
} );
