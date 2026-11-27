/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { BoxGeometry, InstancedMesh, Mesh, MeshLambertNodeMaterial, Scene } from "three/webgpu";
import { CsScene, GenerateGlsl } from "@cse/render";
import { CsSdfMeshLayer, CsSdfProxies, MaskOf, SdfLighting, SdfNodes } from "../Source/Csr/Index";
import { CsSdfRenderReceiver } from "../Source/Csr/CsSdfRenderReceiver";
import { ReorientDynamicPoses, SdfDynamicEdits } from "../Source/Edits/SdfDynamicEdits";
import { ReorientVolume } from "../Source/Engine/SdfVolumeData";
import { ESdfOp, ESdfShape } from "../Source/Edits/SdfEdit";

/** A volume of 2 x 2 x 2 texels, all far from any surface (as a byte of 255 says). */
const Volume = () => ( {
	Data: new Uint8Array( 8 * 4 ).fill( 255 ),
	Resolution: [ 2, 2, 2 ] as [ number, number, number ],
	Min: [ -1, -1, -1 ] as [ number, number, number ],
	Spacing: 1,
	Range: 2,
} );

/** Two edits packed as the game sends them: a sphere added, a box cut. */
function Edits(): Float32Array {
	const edits = new SdfDynamicEdits();

	edits.Add( { Op: ESdfOp.Union, Shape: ESdfShape.Sphere, Params: [ 0.5, 0, 0, 0 ], Position: [ 0, 0, 0 ] } );
	edits.Add( { Op: ESdfOp.Subtract, Shape: ESdfShape.Box, Params: [ 0.5, 0.5, 0.5, 0 ], Position: [ 3, 0, 0 ], MaterialId: 2 } );
	return edits.Packed();
}

describe( "the SDF world's shading state", () => {
	it( "loads Blender world uniforms and volumes into the same sampled field", () => {
		const native = new SdfNodes( "blender" );
		const legacy = new SdfNodes();
		const edits = Edits();
		const wire = edits.slice();
		ReorientDynamicPoses( wire, "blender" );
		native.SetDynamic( wire );
		legacy.SetDynamic( edits );
		for ( let at = 0; at < edits.length; at++ ) {
			expect( native.Dynamic.Data[at] ).toBeCloseTo( legacy.Dynamic.Data[at]!, 5 );
		}
		native.SetOccluders( Float32Array.of( 2, 3, 4, 5 ), 1 );
		const sphere = native.Occluders.array[0] as { toArray(): number[]; };
		expect( sphere.toArray() ).toEqual( [2, 4, -3, 5] );
		const volume = Volume();
		native.SetVolume( ReorientVolume( volume, "blender" ) );
		legacy.SetVolume( volume );
		expect( native.Distance.image.data ).toEqual( legacy.Distance.image.data );
		expect( native.BoundsMin.value.toArray() ).toEqual( legacy.BoundsMin.value.toArray() );
		native.Dispose();
		legacy.Dispose();
	} );

	it.each( [ true, false ] )( "records active world commands dynamically and restores a %s static policy", initial => {
		const scene = new CsScene(); scene.StaticBundle.static = initial;
		const receiver = new CsSdfRenderReceiver( scene );
		const version = scene.StaticBundle.version;
		receiver.Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: false } } );
		expect( scene.StaticBundle.static ).toBe( false );
		expect( scene.StaticBundle.version ).toBeGreaterThan( version );
		receiver.Handle( { Type: "begin", Epoch: 2, Settings: null } );
		expect( scene.StaticBundle.static ).toBe( initial );
		receiver.Handle( { Type: "begin", Epoch: 3, Settings: { Shadows: true } } );
		expect( scene.StaticBundle.static ).toBe( false );
		receiver.Dispose(); expect( scene.StaticBundle.static ).toBe( initial );
	} );
	it.each( [ "Mesh", "March" ] as const )( "applies compact regions to the full %s volume", ( Tier ) => {
		const receiver = new CsSdfRenderReceiver( new CsScene(), { Tier } );
		const volume = {
			...Volume(), Resolution: [ 4, 4, 4 ] as [ number, number, number ],
			Data: new Uint8Array( 4 * 4 * 4 * 4 ).fill( 255 ),
		};

		receiver.Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: false } } );
		for ( const Region of [
			[ 1, 0, 0, 3, 4, 4 ], [ 0, 1, 0, 4, 3, 4 ], [ 0, 0, 1, 4, 4, 3 ],
			[ 0, 0, 0, 3, 4, 4 ], [ 0, 0, 0, 4, 3, 4 ], [ 0, 0, 0, 4, 4, 3 ],
		] as const ) {
			expect( receiver.Handle( {
				Type: "volume", Epoch: 1,
				Volume: { ...volume, Region, Data: new Uint8Array( Region[3] * Region[4] * Region[5] * 4 ) },
			} ) ).toBe( false );
		}
		receiver.Handle( { Type: "volume", Epoch: 1, Volume: volume } );
		const part = { ...volume, Region: [ 1, 1, 1, 2, 2, 2 ] as const, Data: new Uint8Array( 32 ).fill( 7 ) };

		receiver.Handle( { Type: "volumes", Epoch: 1, Volumes: [ part ] } );
		for ( let z = 0; z < 4; z++ ) {
			for ( let y = 0; y < 4; y++ ) {
				for ( let x = 0; x < 4; x++ ) {
					const at = x + y * 4 + z * 16;
					const expected = x >= 1 && x <= 2 && y >= 1 && y <= 2 && z >= 1 && z <= 2 ? 7 : 255;

					expect( receiver.Volume!.Data[at * 4] ).toBe( expected );
					expect( ( receiver.Nodes!.Distance.image.data as Uint8Array )[at] ).toBe( expected );
				}
			}
		}
		receiver.Dispose();
	} );
	it( "patches compact XYZ regions and initializes both textures first", () => {
		const nodes = new SdfNodes();
		const volume = {
			...Volume(), Resolution: [ 4, 4, 4 ] as [ number, number, number ],
			Data: new Uint8Array( 4 * 4 * 4 * 4 ).fill( 255 ),
		};

		nodes.SetVolume( volume );
		const part = {
			...volume, Region: [ 1, 1, 1, 2, 2, 2 ] as const,
			Data: new Uint8Array( 2 * 2 * 2 * 4 ).fill( 7 ),
		};

		nodes.SetVolume( part );
		const distance = nodes.Distance as unknown as {
			layerUpdates: Set<number>; boxUpdates: number[][];
		};

		expect( distance.layerUpdates.size ).toBe( 0 );
		nodes.Distance.onUpdate?.( nodes.Distance );
		nodes.SetVolume( part ); // material texture still awaits its first upload
		expect( distance.layerUpdates.size ).toBe( 0 );
		nodes.Materials.onUpdate?.( nodes.Materials );
		nodes.SetVolume( part );
		expect( [ ...distance.layerUpdates ] ).toEqual( [ 1, 2 ] );
		expect( distance.boxUpdates ).toEqual( [ [ 1, 1, 1, 2, 2, 2 ] ] );
		for ( let z = 0; z < 4; z++ ) {
			for ( let y = 0; y < 4; y++ ) {
				for ( let x = 0; x < 4; x++ ) {
					const at = x + y * 4 + z * 16;
					const expected = x >= 1 && x <= 2 && y >= 1 && y <= 2 && z >= 1 && z <= 2 ? 7 : 255;

					expect( ( nodes.Distance.image.data as Uint8Array )[at] ).toBe( expected );
					expect( ( nodes.Materials.image.data as Uint8Array )[at * 4] ).toBe( expected );
				}
			}
		}
		nodes.Dispose();
	} );
	it( "takes the game's dynamic edits, a volume (slices into it), and lets the textures go", () => {
		const nodes = new SdfNodes();

		nodes.SetDynamic( Edits() );
		expect( [ nodes.EditCount.value, nodes.Layered.value, ( nodes.Edits.array[0] as { w: number; } ).w ] ).toEqual( [ 2, 0, 1 ] );
		expect( nodes.HasVolume ).toBe( false );
		nodes.SetVolume( Volume() );
		const first = nodes.Distance;

		expect( [ nodes.HasVolume, nodes.Range.value, nodes.BoundsSize.value.x, nodes.BoundsMin.value.x ] ).toEqual( [ true, 2, 2, -1 ] );
		nodes.Distance.onUpdate?.( nodes.Distance );
		nodes.Materials.onUpdate?.( nodes.Materials );
		// the slices of the same shape: into the textures it has
		nodes.SetVolume( { ...Volume(), Data: new Uint8Array( 4 * 4 ).fill( 7 ), First: 1 } );
		expect( nodes.Distance ).toBe( first );
		// only the slice that came is sent again
		expect( [ ...( nodes.Distance as unknown as { layerUpdates: Set<number>; } ).layerUpdates ] ).toEqual( [ 1 ] );
		expect( [ ( nodes.Distance.image.data as Uint8Array )[0], ( nodes.Distance.image.data as Uint8Array )[4] ] ).toEqual( [ 255, 7 ] );
		expect( ( nodes.Materials.image.data as Uint8Array )[4 * 4] ).toBe( 7 );
		// another shape: new textures
		nodes.SetVolume( { ...Volume(), Resolution: [ 2, 2, 1 ], Data: new Uint8Array( 4 * 4 ) } );
		expect( nodes.Distance ).not.toBe( first );
		nodes.Dispose();
	} );

	it( "a mask that leaves a layer out: the edits follow the surface's layers", () => {
		const nodes = new SdfNodes();
		const edits = new SdfDynamicEdits();

		edits.Add( { Op: ESdfOp.SmoothUnion, Shape: ESdfShape.Sphere, Params: [ 0.5, 0, 0, 0 ], Position: [ 0, 0, 0 ], SmoothK: 0.2, Mask: 1 } );
		nodes.SetDynamic( edits.Packed() );
		expect( nodes.Layered.value ).toBe( 1 );
	} );
} );

describe( "its shaders, a step at a time (TSL, built as for WebGL2)", () => {
	const camera = new CsScene().Camera;

	it( "the hulls' march: the world with the edits, its colours, light, shadow and depth", () => {
		const nodes = new SdfNodes();
		const proxies = new CsSdfProxies( new Scene(), nodes, new SdfLighting() );
		const scene = new Scene().add( proxies.Mesh );
		// (WGSL: three.js asks a started renderer what writing depth takes)
		const glsl = GenerateGlsl( proxies.Mesh as unknown as Mesh, scene, camera );

		for ( const shader of [ glsl.Fragment ] ) {
			expect( shader ).toMatch( /cseSdfShape/ );
			expect( shader ).toMatch( /cseSdfSmoothMin/ );
			expect( shader ).toMatch( /cseSdfUnrotate/ );
			expect( shader ).toMatch( /cseSdfDecodeTexel/ );
		}
		expect( glsl.Fragment ).toMatch( /discard/ );
		expect( glsl.Fragment ).toMatch( /gl_FragDepth/ );
		proxies.Dispose();
	} );

	it( "the cut chunks (a mask on the dynamic edits) and the meshes' occlusion (per vertex)", () => {
		const nodes = new SdfNodes();
		const layer = new CsSdfMeshLayer( new Scene(), null, { Nodes: nodes } );
		const cut = new Mesh( new BoxGeometry(), layer.CutMaterial! );
		const scene = new CsScene();
		const receiver = new CsSdfRenderReceiver( scene );

		expect( GenerateGlsl( cut, new Scene().add( cut ), camera ).Fragment ).toMatch( /discard/ );
		receiver.Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: false } } );
		scene.Spawn( 1, { Kind: "Box", Size: [ 1, 1, 1 ] }, [ 0, 0, 0, 0, 0, 0, 1 ] );
		const box = scene.Scene.children.find( ( c ) => c instanceof Mesh && c.material instanceof MeshLambertNodeMaterial && c.userData["cseBody"] !== false )! as Mesh;

		expect( GenerateGlsl( box, scene.Scene, scene.Camera ).Vertex ).toMatch( /cseSdfShape/ );
		layer.Dispose();
	} );
} );

describe( "the hulls of the dynamic edits", () => {
	it( "one around every bounded edit, marching the edits that reach it; none without a volume", () => {
		const nodes = new SdfNodes();
		const scene = new Scene();
		const proxies = new CsSdfProxies( scene, nodes, new SdfLighting(), 1 );

		nodes.SetDynamic( Edits() );
		proxies.Update();
		expect( proxies.Count ).toBe( 0 );
		nodes.SetVolume( Volume() );
		proxies.Update();
		// room for one: the second waits
		expect( proxies.Count ).toBe( 1 );
		const uploaded = proxies.Mesh.instanceMatrix.version;

		proxies.Update();
		expect( proxies.Mesh.instanceMatrix.version ).toBe( uploaded );
		expect( proxies.Count ).toBe( 1 );
		const matrix = proxies.Mesh.instanceMatrix.array;

		expect( matrix[12] ).toBeCloseTo( 0 );
		expect( matrix[0] ).toBeGreaterThan( 0.5 );
		// an intersection changes everything: no hull, but in every mask
		const global = new SdfDynamicEdits();

		global.Add( { Op: ESdfOp.Intersect, Shape: ESdfShape.Sphere, Params: [ 1, 0, 0, 0 ], Position: [ 0, 0, 0 ] } );
		nodes.SetDynamic( global.Packed() );
		proxies.Update();
		expect( proxies.Count ).toBe( 0 );
		proxies.Dispose();
		expect( scene.children ).toEqual( [] );
	} );

	it( "a hull's mask: the edits whose reach meets its own, and every intersection", () => {
		const box = ( x: number ) => new Float64Array( [ x, 0, 0, x + 1, 1, 1 ] );

		expect( MaskOf( box( 0 ), [ box( 0 ), box( 0.5 ), box( 5 ), null ] ) ).toBe( 0b1011 );
	} );

	it( "the lights of the scene, its point lights four at most; the palette as linear colours", () => {
		const scene = new CsScene();
		const lighting = new SdfLighting();

		for ( let i = 0; i < 6; i++ ) {
			scene.Lights.Add( i, { Kind: "Point", Position: [ i, 0, 0 ], Range: i === 0 ? 0 : 5, Color: [ 1, 0, 0 ], Intensity: 2 } );
		}
		scene.Lights.SetSun( [ 0, -1, 0 ], [ 1, 1, 1 ], Math.PI );
		lighting.From( scene.Lights );
		expect( [ lighting.PointCount.value, ( lighting.Points.array[0] as { w: number; } ).w, ( lighting.Points.array[2] as { w: number; } ).w, ( lighting.Points.array[1] as { x: number; } ).x ] ).toEqual( [ 4, 1e6, 5, 2 ] );
		expect( lighting.SunDirection.value.y ).toBeCloseTo( -1 );
		expect( lighting.SunColor.value.r ).toBeCloseTo( 1 );
		lighting.SetPalette( [ { r: 0.5, g: 0.5, b: 0.5 } ] );
		expect( ( lighting.Palette.array[7] as { x: number; } ).x ).toBeCloseTo( 0.214, 3 );
	} );
} );

describe( "the chunks a dynamic edit reaches", () => {
	it( "get the cut material; the others, and all of them once the edits go, the plain one", () => {
		const nodes = new SdfNodes();
		const layer = new CsSdfMeshLayer( new Scene(), null, { Nodes: nodes } );
		const Chunk = ( key: string, x: number ) => ( {
			Key: key, Coord: [ 0, 0, 0 ] as [ number, number, number ], Version: 1,
			Mesh: {
				Positions: new Float32Array( [ x, 0, 0, x + 1, 0, 0, x, 0, 1 ] ),
				Normals: new Float32Array( 9 ), Ao: new Float32Array( [ 1, 1, 1 ] ),
				MaterialIds: new Uint16Array( 3 ), MaterialIdsB: new Uint16Array( 3 ), MaterialMix: new Uint8Array( 3 ),
				Indices: new Uint16Array( [ 0, 1, 2 ] ),
			},
		} );

		layer.Apply( { Built: [ Chunk( "near", 3 ), Chunk( "far", 20 ) ], Removed: [], Remaining: 0 } );
		nodes.SetDynamic( Edits() );
		layer.AssignCuts();
		expect( [ layer.MeshOf( "near" )!.material, layer.MeshOf( "far" )!.material ] ).toEqual( [ layer.CutMaterial, layer.Material ] );
		// an intersection reaches every chunk
		const global = new SdfDynamicEdits();

		global.Add( { Op: ESdfOp.Intersect, Shape: ESdfShape.Sphere, Params: [ 1, 0, 0, 0 ], Position: [ 0, 0, 0 ] } );
		nodes.SetDynamic( global.Packed() );
		layer.AssignCuts();
		expect( layer.MeshOf( "far" )!.material ).toBe( layer.CutMaterial );
		nodes.SetDynamic( new Float32Array( 0 ) );
		layer.AssignCuts();
		expect( layer.MeshOf( "near" )!.material ).toBe( layer.Material );
		// without the shading state: nothing to cut
		new CsSdfMeshLayer( new Scene(), null ).AssignCuts();
		layer.Dispose();
	} );
} );

describe( "the world's occlusion on the scene's materials", () => {
	it( "every entity's, there or to come; taken off for a scene without a world; never twice", () => {
		const scene = new CsScene();
		const receiver = new CsSdfRenderReceiver( scene );
		const Color = ( id: number ) => ( ( scene.Scene.children.find( ( c ) => c instanceof Mesh && ( c as unknown as { userData: { id?: number; }; } ) && c.position.x === id ) as Mesh ).material as MeshLambertNodeMaterial ).colorNode;

		scene.Spawn( 1, { Kind: "Box", Size: [ 1, 1, 1 ] }, [ 1, 0, 0, 0, 0, 0, 1 ] );
		receiver.Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: true } } );
		scene.Spawn( 2, { Kind: "Box", Size: [ 1, 1, 1 ] }, [ 2, 0, 0, 0, 0, 0, 1 ] );
		expect( [ Color( 1 ), Color( 2 ) ].every( ( node ) => node !== null ) ).toBe( true );
		receiver.Handle( { Type: "begin", Epoch: 2, Settings: null } );
		expect( [ Color( 1 ), Color( 2 ) ] ).toEqual( [ null, null ] );
		// a page that turns it off: none
		const off = new CsScene();

		const plain = new CsSdfRenderReceiver( off, { Occlusion: false, Palette: [ { r: 1, g: 0, b: 0 } ] } );

		plain.Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: true } } );
		off.Spawn( 1, { Kind: "Box", Size: [ 1, 1, 1 ] }, [ 0, 0, 0, 0, 0, 0, 1 ] );
		expect( ( ( off.Scene.children.find( ( c ) => c instanceof Mesh && !( c instanceof InstancedMesh ) ) as Mesh ).material as MeshLambertNodeMaterial ).colorNode ).toBeNull();
		plain.Handle( { Type: "begin", Epoch: 2, Settings: { Shadows: true } } );
		// a shading not added: nothing to take off
		scene.RemoveShading( { Apply: () => undefined, Remove: () => undefined } );
		receiver.Dispose();
	} );
} );

describe( "the meshes darkening the world", () => {
	it( "the sixteen nearest the camera, small enough, instances one by one; none when the page turns occlusion off", () => {
		const scene = new CsScene();
		const receiver = new CsSdfRenderReceiver( scene, { MaxOccluderRadius: 1 } );

		receiver.Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: false } } );
		scene.Camera.position.set( 0, 0, 0 );
		// twenty balls coming nearer, one far behind them, one too large
		scene.SpawnInstances( 1, { Kind: "Sphere", Diameter: 1 }, [ ...Array.from( { length: 20 }, ( _, i ) => [ 20 - i, 0, 0, 0, 0, 0, 1 ] as const ), [ 30, 0, 0, 0, 0, 0, 1 ] as const ] );
		scene.Spawn( 2, { Kind: "Sphere", Diameter: 4 }, [ 0.5, 0, 0, 0, 0, 0, 1 ] );
		scene.Scene.updateMatrixWorld( true );
		scene.BeforeRender.forEach( ( before ) => before() );
		const nodes = receiver.Nodes!;
		const spheres = ( nodes.Occluders.array as Array<{ x: number; w: number; }> ).slice( 0, 16 );

		expect( nodes.OccluderCount.value ).toBe( 16 );
		expect( spheres.map( ( s ) => Math.round( s.x ) ) ).toEqual( Array.from( { length: 16 }, ( _, i ) => i + 1 ) );
		expect( spheres[0]!.w ).toBeCloseTo( 0.5 );
		receiver.Dispose();
		const off = new CsScene();
		const plain = new CsSdfRenderReceiver( off, { Occlusion: false } );

		plain.Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: false } } );
		off.Spawn( 1, { Kind: "Sphere", Diameter: 1 }, [ 1, 0, 0, 0, 0, 0, 1 ] );
		off.Scene.updateMatrixWorld( true );
		off.BeforeRender.forEach( ( before ) => before() );
		expect( plain.Nodes!.OccluderCount.value ).toBe( 0 );
		// with the default radius: a ball of 1 m darkens it
		const near = new CsScene();
		const lit = new CsSdfRenderReceiver( near );

		lit.Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: false } } );
		near.Spawn( 1, { Kind: "Sphere", Diameter: 2 }, [ 1, 0, 0, 0, 0, 0, 1 ] );
		near.Scene.updateMatrixWorld( true );
		near.BeforeRender.forEach( ( before ) => before() );
		expect( lit.Nodes!.OccluderCount.value ).toBe( 1 );
	} );

	it( "in the chunks' shaders, the world's own meshes not counted as bodies", () => {
		const nodes = new SdfNodes();
		const scene = new Scene();
		const layer = new CsSdfMeshLayer( scene, null, { Nodes: nodes } );
		const chunk = new Mesh( new BoxGeometry(), layer.Material );

		expect( GenerateGlsl( chunk, scene.add( chunk ), new CsScene().Camera ).Fragment ).toMatch( /nodeUniform|Occluders|for \(/ );
		layer.Dispose();
	} );
} );
