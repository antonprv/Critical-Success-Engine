/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// CSRender's demo page: a few of the engine's primitives on the backend the
// page asks for (?gpu=webgpu|webgl2|webgl1; else the best there is; on
// WebGL1, ?gl1ext=none leaves bare WebGL 1.0, no extensions). Its
// title says what drew once a frame is on the screen.
import { BackendChoiceOf, CsRenderer, CsScene } from "../Source/Index";

const canvas = document.getElementById( "view" ) as HTMLCanvasElement;
const query = new URLSearchParams( location.search );
const gpu = BackendChoiceOf( query.get( "gpu" ) );
const bare = query.get( "gl1ext" ) === "none";

async function Start(): Promise<void> {
	const renderer = await CsRenderer.Create( canvas, { Backend: gpu, Gl1Hide: bare ? "all" : [] } );
	const scene: CsScene = new CsScene( { Compile: ( mesh ): Promise<void> => renderer.Compile( mesh, scene ) } );

	renderer.Resize( canvas.clientWidth, canvas.clientHeight, devicePixelRatio );
	scene.SetAspect( canvas.clientWidth / canvas.clientHeight );
	scene.PoseCamera( [ 0, 3, 8, -0.17, 0, 0, 0.985 ], Math.PI / 3 );
	scene.Spawn( 1, { Kind: "Box", Size: [ 10, 0.2, 10 ] }, [ 0, -0.1, 0, 0, 0, 0, 1 ], [ 0.5, 0.5, 0.45 ] );
	scene.Spawn( 2, { Kind: "Box", Size: [ 1, 1, 1 ] }, [ -2, 0.5, 0, 0, 0.38, 0, 0.92 ], [ 0.85, 0.55, 0.25 ] );
	scene.Spawn( 3, { Kind: "Sphere", Diameter: 1.2 }, [ 0, 0.6, 0, 0, 0, 0, 1 ], [ 0.3, 0.3, 0.35 ] );
	scene.Spawn( 4, { Kind: "Capsule", Radius: 0.4, Height: 1.6 }, [ 2, 0.8, 0, 0, 0, 0, 1 ], [ 0.25, 0.6, 0.8 ] );
	scene.Spawn( 5, { Kind: "Box", Size: [ 1, 1, 1 ] }, [ 0, 0.5, -2, 0, 0, 0, 1 ], [ 1, 1, 1 ], "Basic" );
	let frames = 0;
	const Frame = (): void => {
		renderer.Render( scene );
		if ( ++frames === 30 ) {
			document.title = `CSRender (${ renderer.Backend })`;
		}
		requestAnimationFrame( Frame );
	};

	requestAnimationFrame( Frame );
}

Start().catch( ( error: Error ) => {
	document.title = `failed: ${ error.message }`;
	console.error( error );
} );
