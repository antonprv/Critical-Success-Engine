/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { DirectionalLight, Mesh, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, PointLight, SpotLight, Vector3, type Texture } from "three/webgpu";
import { CSMShadowNode } from "three/addons/csm/CSMShadowNode.js";
import { CsRenderer, CsScene, type RendererLike } from "../Source/Index";

const Unit = ( v: { x: number; y: number; z: number; } ) => [ v.x, v.y, v.z ].map( ( n ) => Math.round( n * 1000 ) / 1000 );

describe( "the scene's light", () => {
	it( "uses Blender camera forward, camera up and light directions in a Blender scene", () => {
		const scene = new CsScene( { Basis: "blender" } );
		scene.PoseCamera( [2, 3, 4, 0, 0, 0, 1], 1 );
		expect( scene.Camera.position.toArray() ).toEqual( [2, 3, 4] );
		const forward = scene.Camera.getWorldDirection( new Vector3() );
		expect( forward.y ).toBeCloseTo( 1 );
		expect( forward.z ).toBeCloseTo( 0 );
		expect( scene.Camera.up.toArray() ).toEqual( [0, 0, 1] );
		expect( scene.Lights.Sky.position.toArray() ).toEqual( [0, 0, 1] );
		scene.Lights.SetSun( [0, 0, -1] );
		expect( Unit( scene.Lights.Sun.position ) ).toEqual( [0, 0, 50] );
		scene.Lights.Add( 10, { Kind: "Spot", Position: [0, 0, 0], Direction: [0, 1, 0], Angle: 0.5 } );
		scene.Lights.SetPose( 10, [2, 3, 4, 0, 0, 0, 1] );
		const spot = scene.Scene.children.find( item => item instanceof SpotLight ) as SpotLight;
		expect( spot.target.position.toArray() ).toEqual( [2, 4, 4] );
		const s = Math.SQRT1_2;
		scene.PoseCamera( [2, 3, 4, 0, 0, s, s], 1 );
		scene.Camera.getWorldDirection( forward );
		expect( forward.x ).toBeCloseTo( -1 );
		expect( forward.y ).toBeCloseTo( 0 );
	} );

	it( "a sky light and a sun, as the Babylon renderer has them, set as asked", () => {
		const { Lights, Scene } = new CsScene();

		expect( Scene.children ).toEqual( expect.arrayContaining( [ Lights.Sky, Lights.Sun, Lights.Sun.target ] ) );
		// shining down and away: from above, behind
		expect( Unit( Lights.Sun.position.clone().sub( Lights.Sun.target.position )
			.normalize() ) ).toEqual( [ 0.337, 0.842, 0.421 ] );
		Lights.SetSky( [ 1, 0, 0 ], [ 0, 0, 1 ], 2 );
		expect( [ Lights.Sky.color.r, Lights.Sky.groundColor.b, Lights.Sky.intensity ] ).toEqual( [ 1, 1, 2 ] );
		Lights.SetSun( [ 0, -2, 0 ], [ 0, 1, 0 ], 3 );
		expect( [ Unit( Lights.Sun.position ), Lights.Sun.color.g, Lights.Sun.intensity ] ).toEqual( [ [ 0, 50, 0 ], 1, 3 ] );
		Lights.SetSun( [ 0, 0, 0 ] );
		expect( Lights.Sun.intensity ).toBe( 3 );
	} );

	it( "lights by id: directional, point and spot, replaced and removed", () => {
		const { Lights, Scene } = new CsScene();

		Lights.Add( 1, { Kind: "Directional", Direction: [ 1, 0, 0 ], Color: [ 1, 0.5, 0 ], Intensity: 2 } );
		Lights.Add( 2, { Kind: "Point", Position: [ 1, 2, 3 ], Range: 8, Shadows: true } );
		Lights.Add( 3, { Kind: "Spot", Position: [ 0, 4, 0 ], Direction: [ 0, -1, 0 ], Angle: 0.5, Penumbra: 0.2, Range: 10 } );
		Lights.Add( 4, { Kind: "Point", Position: [ 0, 0, 0 ] } );
		Lights.Add( 5, { Kind: "Spot", Position: [ 0, 0, 0 ], Direction: [ 1, 0, 0 ], Angle: 0.3 } );
		const [ directional, point, spot, plain, cone ] = Scene.children.filter( ( c ) => c instanceof PointLight || c instanceof SpotLight || ( c instanceof DirectionalLight && c !== Lights.Sun ) ) as [ DirectionalLight, PointLight, SpotLight, PointLight, SpotLight ];

		expect( Lights.Count ).toBe( 5 );
		expect( [ directional.intensity, directional.color.g < 0.5, directional.castShadow, Unit( directional.position ) ] ).toEqual( [ 2, true, false, [ -50, 0, 0 ] ] );
		expect( [ Unit( point.position ), point.distance, point.castShadow ] ).toEqual( [ [ 1, 2, 3 ], 8, true ] );
		expect( [ Unit( spot.target.position ), spot.angle, spot.penumbra, spot.distance, spot.castShadow ] ).toEqual( [ [ 0, 3, 0 ], 0.5, 0.2, 10, false ] );
		expect( [ plain.distance, plain.intensity, cone.penumbra, cone.distance ] ).toEqual( [ 0, 1, 0, 0 ] );
		expect( Scene.children ).toContain( spot.target );
		Lights.Add( 3, { Kind: "Point", Position: [ 0, 1, 0 ] } );
		expect( [ Lights.Count, Scene.children.includes( spot ), Scene.children.includes( spot.target ) ] ).toEqual( [ 5, false, false ] );
		expect( Lights.Has( 3 ) ).toBe( true );
		Lights.Remove( 1 );
		Lights.Remove( 99 );
		expect( Scene.children.includes( directional.target ) ).toBe( false );
		Lights.Clear();
		expect( [ Lights.Count, Lights.Has( 2 ) ] ).toEqual( [ 0, false ] );
	} );

	it( "the sun's shadows: cascades over the view, followed as the camera changes", () => {
		const scene = new CsScene();
		const { Lights } = scene;
		const update = vi.spyOn( CSMShadowNode.prototype, "updateFrustums" ).mockImplementation( () => undefined );

		expect( Lights.Shadows ).toBe( false );
		// not yet drawn: no camera for the cascades yet, nothing to follow
		Lights.SetShadows( {} );
		scene.SetAspect( 2 );
		expect( update ).not.toHaveBeenCalled();
		const cascades = Lights.Sun.shadow.shadowNode as unknown as CSMShadowNode;

		expect( [ Lights.Shadows, cascades.cascades, cascades.maxFar, Lights.Sun.shadow.mapSize.x ] ).toEqual( [ true, 3, 60, 2048 ] );
		cascades.camera = scene.Camera;
		scene.PoseCamera( [ 0, 1, 2, 0, 0, 0, 1 ], 1 );
		scene.SetAspect( 1.5 );
		expect( update ).toHaveBeenCalledTimes( 2 );
		Lights.SetShadows( { Cascades: 9, MapSize: 512, Far: 20 } );
		const four = Lights.Sun.shadow.shadowNode as unknown as CSMShadowNode;

		expect( [ four.cascades, four.maxFar, Lights.Sun.shadow.mapSize.y, four.fade ] ).toEqual( [ 4, 20, 512, true ] );
		Lights.SetShadows( { Cascades: 0 } );
		expect( ( Lights.Sun.shadow.shadowNode as unknown as CSMShadowNode ).cascades ).toBe( 1 );
		Lights.SetShadows( null );
		expect( Lights.Shadows ).toBe( false );
	} );
} );

describe( "physically based surfaces", () => {
	it( "Standard and Physical: roughness, metalness, a clear coat, light of their own", () => {
		const scene = new CsScene();
		const Material = ( id: number ) => ( scene as unknown as { _materials: Map<number, MeshPhysicalNodeMaterial>; } )._materials.get( id )!;

		scene.Spawn( 1, { Kind: "Sphere", Diameter: 1 }, [ 0, 0, 0, 0, 0, 0, 1 ], [ 1, 0, 0 ], "Standard", { Roughness: 0.25, Metalness: 1, Emissive: [ 0, 1, 0 ], EmissiveIntensity: 2 } );
		scene.Spawn( 2, { Kind: "Sphere", Diameter: 1 }, [ 0, 0, 0, 0, 0, 0, 1 ], [ 1, 0, 0 ], "Physical", { Clearcoat: 1, ClearcoatRoughness: 0.1 } );
		scene.Spawn( 3, { Kind: "Sphere", Diameter: 1 }, [ 0, 0, 0, 0, 0, 0, 1 ], [ 1, 0, 0 ], "Basic", { Roughness: 0.5 } );
		const [ standard, physical ] = [ Material( 1 ), Material( 2 ) ];

		expect( standard ).toBeInstanceOf( MeshStandardNodeMaterial );
		expect( [ standard.roughness, standard.metalness, standard.emissive.g, standard.emissiveIntensity ] ).toEqual( [ 0.25, 1, 1, 2 ] );
		expect( physical ).toBeInstanceOf( MeshPhysicalNodeMaterial );
		expect( [ physical.roughness, physical.metalness, physical.clearcoat, physical.clearcoatRoughness ] ).toEqual( [ 1, 0, 1, 0.1 ] );
		// changed later: what is given, the rest stays
		scene.SetSurface( 1, { Roughness: 0.75 } );
		scene.SetSurface( 2, { Metalness: 0.5 } );
		scene.SetSurface( 3, { Roughness: 0.1 } );
		scene.SetSurface( 99, { Roughness: 0.1 } );
		expect( [ standard.roughness, standard.metalness, physical.metalness, physical.clearcoat ] ).toEqual( [ 0.75, 1, 0.5, 1 ] );
		// lit surfaces cast and take the sun's shadows; an unlit one doesn't
		const meshes = scene.Scene.children.filter( ( c ) => c instanceof Mesh ) as Mesh[];

		expect( meshes.map( ( mesh ) => mesh.castShadow && mesh.receiveShadow ) ).toEqual( [ true, true, false ] );
	} );
} );

describe( "the environment and the shadows, as the renderer draws them", () => {
	function Three() {
		return {
			init: vi.fn( async () => undefined ), setPixelRatio: vi.fn(), setSize: vi.fn(), render: vi.fn(),
			compileAsync: vi.fn( async () => undefined ), dispose: vi.fn(), shadowMap: { enabled: false },
			info: { render: { drawCalls: 0, triangles: 0 } }, backend: {},
		} satisfies RendererLike;
	}

	it( "makes the environment a scene asks for, once, and lets go of the old one", async () => {
		const three = Three();
		const textures: { dispose: ReturnType<typeof vi.fn>; }[] = [];
		const MakeEnvironment = vi.fn( () => {
			const texture = { dispose: vi.fn() };

			textures.push( texture );
			return texture as unknown as Texture;
		} );
		const renderer = await CsRenderer.Create( { getContext: () => ( {} ) } as unknown as OffscreenCanvas, { Backend: "webgl2", Make: () => three, MakeEnvironment } );
		const scene = new CsScene();

		renderer.Render( scene );
		expect( [ MakeEnvironment.mock.calls.length, scene.Scene.environment ] ).toEqual( [ 0, null ] );
		scene.SetEnvironment( "Room", 0.5 );
		renderer.Render( scene );
		renderer.Render( scene );
		expect( MakeEnvironment ).toHaveBeenCalledTimes( 1 );
		expect( MakeEnvironment ).toHaveBeenCalledWith( three, "Room" );
		expect( [ scene.Scene.environment, scene.Scene.environmentIntensity, scene.Environment ] ).toEqual( [ textures[0], 0.5, "Room" ] );
		scene.SetEnvironment( null );
		renderer.Render( scene );
		expect( [ scene.Scene.environment, textures[0]!.dispose.mock.calls.length ] ).toEqual( [ null, 1 ] );
	} );

	it( "turns shadows on with the sun's; never on WebGL1, nor the environment", async () => {
		const three = Three();
		const renderer = await CsRenderer.Create( { getContext: () => ( {} ) } as unknown as OffscreenCanvas, { Backend: "webgl2", Make: () => three } );
		const scene = new CsScene();

		scene.Lights.SetShadows( {} );
		renderer.Render( scene );
		expect( three.shadowMap.enabled ).toBe( true );
		const one = Three();
		const MakeEnvironment = vi.fn();
		const gl1 = { getExtension: () => null, getSupportedExtensions: () => [] };
		const webgl1 = await CsRenderer.Create( { getContext: () => gl1 } as unknown as OffscreenCanvas, { Backend: "webgl1", Make: () => one, MakeEnvironment } );

		scene.SetEnvironment( "Room" );
		webgl1.Render( scene );
		expect( [ one.shadowMap.enabled, MakeEnvironment.mock.calls.length ] ).toEqual( [ false, 0 ] );
	} );

	it( "the room's light by default (three.js's PMREM: it needs a GPU), made with pipelines made at once", async () => {
		const three = Three();
		const pipelines = { asyncPipelines: true };

		( three as { _pipelines?: typeof pipelines; } )._pipelines = pipelines;
		const renderer = await CsRenderer.Create( { getContext: () => ( {} ) } as unknown as OffscreenCanvas, { Backend: "webgl2", Make: () => three } );
		const scene = new CsScene();

		scene.SetEnvironment( "Room" );
		expect( () => renderer.Render( scene ) ).toThrow();
		// the background pipelines back as they were, failed or not
		expect( pipelines.asyncPipelines ).toBe( true );
		// a renderer without them (before init) makes it all the same
		const bare = await CsRenderer.Create( { getContext: () => ( {} ) } as unknown as OffscreenCanvas, { Backend: "webgl2", Make: () => Three() } );

		expect( () => bare.Render( scene ) ).toThrow();
	} );
} );
