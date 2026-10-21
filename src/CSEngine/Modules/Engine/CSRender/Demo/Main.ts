/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// CSRender's demo page, on the backend the page asks for
// (?gpu=webgpu|webgl2|webgl1; else the best there is; on WebGL1,
// ?gl1ext=none leaves bare WebGL 1.0, no extensions). ?scene=pbr: physically
// based spheres in the three kinds of light, the sun's cascaded shadows and
// the room's image-based light; else a few of the engine's primitives. Its
// title says what drew once every shader is compiled and frames are on the
// screen (the pixel tests wait for it).
import { BackendChoiceOf, CsRenderer, CsScene } from "../Source/Index";

const canvas = document.getElementById( "view" ) as HTMLCanvasElement;
const query = new URLSearchParams( location.search );
const gpu = BackendChoiceOf( query.get( "gpu" ) );
const bare = query.get( "gl1ext" ) === "none";

function Primitives( scene: CsScene ): void {
	scene.PoseCamera( [ 0, 3, 8, -0.17, 0, 0, 0.985 ], Math.PI / 3 );
	scene.Spawn( 1, { Kind: "Box", Size: [ 10, 0.2, 10 ] }, [ 0, -0.1, 0, 0, 0, 0, 1 ], [ 0.5, 0.5, 0.45 ] );
	scene.Spawn( 2, { Kind: "Box", Size: [ 1, 1, 1 ] }, [ -2, 0.5, 0, 0, 0.38, 0, 0.92 ], [ 0.85, 0.55, 0.25 ] );
	scene.Spawn( 3, { Kind: "Sphere", Diameter: 1.2 }, [ 0, 0.6, 0, 0, 0, 0, 1 ], [ 0.3, 0.3, 0.35 ] );
	scene.Spawn( 4, { Kind: "Capsule", Radius: 0.4, Height: 1.6 }, [ 2, 0.8, 0, 0, 0, 0, 1 ], [ 0.25, 0.6, 0.8 ] );
	scene.Spawn( 5, { Kind: "Box", Size: [ 1, 1, 1 ] }, [ 0, 0.5, -2, 0, 0, 0, 1 ], [ 1, 1, 1 ], "Basic" );
}

function Pbr( scene: CsScene ): void {
	scene.PoseCamera( [ 0, 4.5, 9, -0.22, 0, 0, 0.975 ], Math.PI / 3.2 );
	scene.SetEnvironment( "Room", 0.3 );
	scene.Lights.SetSky( [ 0.7, 0.8, 1 ], [ 0.25, 0.22, 0.2 ], 0.25 );
	scene.Lights.SetSun( [ 1, -0.6, -0.7 ], [ 1, 0.96, 0.9 ], 3 );
	scene.Lights.SetShadows( { Cascades: 3, MapSize: 1024, Far: 30 } );
	scene.Lights.Add( 1, { Kind: "Point", Position: [ -3.5, 1.2, 2 ], Color: [ 1, 0.55, 0.2 ], Intensity: 12, Range: 8 } );
	scene.Lights.Add( 2, { Kind: "Spot", Position: [ 3.5, 4, 2.5 ], Direction: [ -0.3, -1, -0.4 ], Angle: 0.45, Penumbra: 0.4, Color: [ 0.4, 0.7, 1 ], Intensity: 60, Range: 12 } );
	scene.Spawn( 1, { Kind: "Box", Size: [ 14, 0.2, 10 ] }, [ 0, -0.1, 0, 0, 0, 0, 1 ], [ 0.55, 0.55, 0.52 ], "Standard", { Roughness: 0.85 } );
	for ( let i = 0; i < 5; i++ ) {
		const x = ( i - 2 ) * 1.6;

		// rough to smooth: a dielectric row in front, a metal one behind
		scene.Spawn( 10 + i, { Kind: "Sphere", Diameter: 1.1 }, [ x, 0.55, 1, 0, 0, 0, 1 ], [ 0.8, 0.15, 0.12 ], "Standard", { Roughness: 1 - i / 4, Metalness: 0 } );
		scene.Spawn( 20 + i, { Kind: "Sphere", Diameter: 1.1 }, [ x, 0.55, -1, 0, 0, 0, 1 ], [ 0.95, 0.8, 0.45 ], "Standard", { Roughness: 1 - i / 4, Metalness: 1 } );
	}
	scene.Spawn( 30, { Kind: "Sphere", Diameter: 1.1 }, [ 0, 0.55, -3, 0, 0, 0, 1 ], [ 0.1, 0.25, 0.7 ], "Physical", { Roughness: 0.6, Clearcoat: 1, ClearcoatRoughness: 0.05 } );
	scene.Spawn( 31, { Kind: "Box", Size: [ 0.8, 2.4, 0.8 ] }, [ -3.2, 1.2, -2.5, 0, 0.3, 0, 0.954 ], [ 0.6, 0.62, 0.65 ], "Standard", { Roughness: 0.5 } );
	scene.Spawn( 32, { Kind: "Sphere", Diameter: 0.25 }, [ -3.5, 1.2, 2, 0, 0, 0, 1 ], [ 1, 0.7, 0.4 ], "Basic" );
}

async function Start(): Promise<void> {
	const renderer = await CsRenderer.Create( canvas, { Backend: gpu, Gl1Hide: bare ? "all" : [] } );
	const scene: CsScene = new CsScene( { Compile: ( mesh ): Promise<void> => renderer.Compile( mesh, scene ) } );

	renderer.Resize( canvas.clientWidth, canvas.clientHeight, devicePixelRatio );
	scene.SetAspect( canvas.clientWidth / canvas.clientHeight );
	( query.get( "scene" ) === "pbr" ? Pbr : Primitives )( scene );
	let frames = 0;
	let compiled = false;
	const Frame = (): void => {
		renderer.Render( scene );
		if ( compiled && ++frames === 30 ) {
			document.title = `CSRender (${ renderer.Backend })`;
		}
		requestAnimationFrame( Frame );
	};

	void scene.Compiled.then( () => {
		compiled = true;
	} );
	requestAnimationFrame( Frame );
}

Start().catch( ( error: Error ) => {
	document.title = `failed: ${ error.message }`;
	console.error( error );
} );
