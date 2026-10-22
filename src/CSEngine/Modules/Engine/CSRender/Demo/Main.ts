/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// CSRender's demo page, on the backend the page asks for
// (?gpu=webgpu|webgl2|webgl1; else the best there is; on WebGL1,
// ?gl1ext=none leaves bare WebGL 1.0, no extensions). ?scene=pbr: physically
// based spheres in the three kinds of light, the sun's cascaded shadows and
// the room's image-based light; ?scene=models: what the loaders load (a
// skinned glTF with morph targets, meshopt, Draco, KTX2) and instances, a
// batch, levels of detail; ?scene=lights: six coloured point lights over
// boxes (?lighting=forward|plus: Forward or Forward+, the same picture);
// else a few of the engine's primitives. Its
// title says what drew once every shader is compiled and frames are on the
// screen (the pixel tests wait for it).
import { BackendChoiceOf, CsModels, CsRenderer, CsScene, type CsPose } from "../Source/Index";

const canvas = document.getElementById( "view" ) as HTMLCanvasElement;
const query = new URLSearchParams( location.search );
const gpu = BackendChoiceOf( query.get( "gpu" ) );
const bare = query.get( "gl1ext" ) === "none";
// ?aa=fxaa: edges smoothed by FXAA
const smooth = query.get( "aa" ) === "fxaa";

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

function Lights( scene: CsScene ): void {
	scene.PoseCamera( [ 0, 6, 9, -0.3, 0, 0, 0.954 ], Math.PI / 3.2 );
	scene.Lights.SetSky( [ 0.6, 0.7, 0.9 ], [ 0.2, 0.2, 0.2 ], 0.1 );
	scene.Lights.SetSun( [ 0.3, -1, -0.2 ], [ 1, 1, 1 ], 0.2 );
	scene.Spawn( 1, { Kind: "Box", Size: [ 14, 0.2, 10 ] }, [ 0, -0.1, 0, 0, 0, 0, 1 ], [ 0.7, 0.7, 0.68 ] );
	const colors: Array<[ number, number, number ]> = [ [ 1, 0.3, 0.2 ], [ 0.3, 1, 0.3 ], [ 0.3, 0.5, 1 ], [ 1, 0.9, 0.3 ], [ 1, 0.3, 1 ], [ 0.3, 1, 1 ] ];

	colors.forEach( ( color, i ) => {
		const x = ( i % 3 - 1 ) * 4;
		const z = i < 3 ? -2 : 2;

		scene.Lights.Add( 1 + i, { Kind: "Point", Position: [ x, 1.2, z ], Color: color, Intensity: 8, Range: 6 } );
		scene.Spawn( 10 + i, { Kind: "Box", Size: [ 0.8, 0.8, 0.8 ] }, [ x + 1.2, 0.4, z, 0, 0.38, 0, 0.92 ], [ 0.8, 0.8, 0.8 ] );
	} );
}

const Asset = ( name: string ): string => new URL( `./Assets/${ name }`, import.meta.url ).href;

async function Models( scene: CsScene, renderer: CsRenderer ): Promise<void> {
	const models = await CsModels.Create( renderer );
	const At = ( x: number, y: number, z: number, turn = 0 ): CsPose => [ x, y, z, 0, Math.sin( turn / 2 ), 0, Math.cos( turn / 2 ) ];

	scene.PoseCamera( [ 0, 3.2, 8.5, -0.17, 0, 0, 0.985 ], Math.PI / 3.2 );
	scene.SetEnvironment( "Room", 0.4 );
	scene.Lights.SetShadows( { Cascades: 2, MapSize: 1024, Far: 30 } );
	scene.Spawn( 100, { Kind: "Box", Size: [ 16, 0.2, 10 ] }, [ 0, -0.1, 0, 0, 0, 0, 1 ], [ 0.5, 0.52, 0.5 ], "Standard", { Roughness: 0.9 } );
	const [ robot, knot, bunny, etc1s, uastc ] = await Promise.all( [
		models.Load( Asset( "RobotExpressive.glb" ) ),
		models.Load( Asset( "knot-meshopt.glb" ) ),
		models.Geometry( Asset( "bunny.drc" ) ),
		models.Texture( Asset( "2d_etc1s.ktx2" ) ),
		models.Texture( Asset( "2d_uastc.ktx2" ) ),
	] );

	// skinned, posed by its animation, a face of a morph target
	scene.SpawnModel( 1, robot, At( -4.5, 0, 0.5, 0.5 ), 0.45 );
	scene.Animate( 1, "Wave", 0.6 );
	scene.SetMorph( 1, "Surprised", 1 );
	// meshopt, Draco
	scene.SpawnModel( 2, knot, At( -1.8, 1, 0 ) );
	bunny.computeVertexNormals();
	bunny.center();
	bunny.scale( 9, 9, 9 );
	scene.Spawn( 3, { Kind: "Geometry", Geometry: bunny }, At( 0.4, 0.75, 0, -0.6 ), [ 0.85, 0.75, 0.6 ], "Standard", { Roughness: 0.6 } );
	// KTX2: ETC1S and UASTC, transcoded to what the GPU takes
	scene.Spawn( 4, { Kind: "Box", Size: [ 1, 1, 1 ] }, At( 2.2, 0.5, 0.6, 0.4 ), [ 1, 1, 1 ], "Standard" );
	scene.SetTexture( 4, etc1s );
	scene.Spawn( 5, { Kind: "Box", Size: [ 1, 1, 1 ] }, At( 3.8, 0.5, 0.6, -0.4 ), [ 1, 1, 1 ], "Standard" );
	scene.SetTexture( 5, uastc );
	// instances on a ring, a batch of shapes in a row, two LODs near and far
	scene.SpawnInstances( 6, { Kind: "Box", Size: [ 0.25, 0.25, 0.25 ] }, Array.from( { length: 24 }, ( _, i ) => At( Math.cos( i / 24 * Math.PI * 2 ) * 1.4 - 0.6, 0.13, Math.sin( i / 24 * Math.PI * 2 ) * 1.4 - 2.8, i / 3 ) ), [ 0.3, 0.55, 0.9 ] );
	scene.SpawnBatch( 7, Array.from( { length: 8 }, ( _, i ) => ( {
		Shape: i % 2 ? { Kind: "Sphere", Diameter: 0.45 } : { Kind: "Cylinder", Diameter: 0.4, Height: 0.6 },
		Pose: At( -6 + i * 0.6, 0.3, 3, 0 ),
		Color: [ i / 8, 1 - i / 8, 0.4 ],
	} ) ) );
	const Lod = ( id: number, pose: CsPose ): void => scene.SpawnLod( id, [
		{ Shape: { Kind: "Sphere", Diameter: 0.8 }, Distance: 0, Color: [ 0.9, 0.3, 0.3 ] },
		{ Shape: { Kind: "Box", Size: [ 0.7, 0.7, 0.7 ] }, Distance: 12, Color: [ 0.3, 0.8, 0.3 ] },
	], pose );

	Lod( 8, At( 3, 0.4, 3 ) );
	Lod( 9, At( 4, 0.4, -4 ) );
}

async function Start(): Promise<void> {
	// ?lighting=forward|plus (else Auto)
	const lighting = { forward: "Forward", plus: "ForwardPlus" }[query.get( "lighting" ) ?? ""] as "Forward" | "ForwardPlus" | undefined;
	const renderer = await CsRenderer.Create( canvas, { Backend: gpu, Gl1Hide: bare ? "all" : [], Fxaa: smooth, ...lighting ? { Lighting: lighting } : {} } );
	const scene: CsScene = new CsScene( {
		Compile: ( mesh ): Promise<void> => renderer.Compile( mesh, scene ),
		Batches: renderer.Backend === "WebGL1" ? "Merged" : "Batched",
	} );

	renderer.Resize( canvas.clientWidth, canvas.clientHeight, devicePixelRatio );
	scene.SetAspect( canvas.clientWidth / canvas.clientHeight );
	const wanted = query.get( "scene" );
	const loaded = wanted === "models"
		? Models( scene, renderer )
		: Promise.resolve( ( wanted === "pbr" ? Pbr : wanted === "lights" ? Lights : Primitives )( scene ) );
	let frames = 0;
	let compiled = false;
	const Frame = (): void => {
		renderer.Render( scene );
		if ( compiled && ++frames === 30 ) {
			document.title = `CSRender (${ renderer.Backend })`;
			// how the lights were drawn (the pixel tests check the mode asked for)
			document.body.dataset["lighting"] = renderer.Lighting;
		}
		requestAnimationFrame( Frame );
	};

	void loaded.then( () => scene.Compiled ).then( () => {
		compiled = true;
	}, ( error: Error ) => {
		document.title = `failed: ${ error.message }`;
		console.error( error );
	} );
	requestAnimationFrame( Frame );
}

Start().catch( ( error: Error ) => {
	document.title = `failed: ${ error.message }`;
	console.error( error );
} );
