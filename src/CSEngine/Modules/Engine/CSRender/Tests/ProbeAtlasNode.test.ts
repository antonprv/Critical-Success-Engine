import { expect, it } from "vitest";
import { context, vec3 } from "three/tsl";
import {
	BoxGeometry, DataTexture, Mesh, MeshBasicNodeMaterial,
	MeshStandardNodeMaterial, Vector3,
} from "three/webgpu";
import { CsScene } from "../Source/CsScene";
import { InterpolateProbeAtlasNode } from "../Source/ProbeAtlasNode";
import { GenerateGlsl, GenerateWgsl } from "../Source/Shaders";

it(
	"binds probe lighting to lit materials and restores the previous context",
	() => {
		const scene = new CsScene();
		const geometry = new BoxGeometry();
		const lit = new MeshStandardNodeMaterial();
		const unlit = new MeshBasicNodeMaterial();
		const previous = context( { previous: true } );
		const atlas = new DataTexture( new Uint8Array( 36 ).fill( 128 ), 9, 1 );
		const visibility = new DataTexture( new Uint8Array( 256 ), 8, 8 );
		const mesh = new Mesh( geometry, lit );
		const field = {
			size: [1, 1, 1] as const,
			origin: new Vector3(),
			spacing: new Vector3( 1, 1, 1 ),
		};

		try {
			unlit.lights = false;
			lit.contextNode = previous;
			scene.Shaded( lit );
			scene.Shaded( unlit );
			scene.Scene.add( mesh );
			scene.SetProbeLighting( { atlas, field: { ...field, band: 1 } } );
			expect( lit.contextNode ).not.toBe( previous );
			expect( lit.contextNode?.value )
				.toMatchObject( { previous: true } );
			expect( unlit.contextNode ).toBeNull();
			const diffuse = GenerateGlsl( mesh, scene.Scene, scene.Camera );

			expect( diffuse.Fragment ).toMatch( /\btexture\(/u );
			scene.SetProbeLighting( {
				atlas,
				field: {
					...field, band: 2, signedRange: 2,
					visibility: { atlas: visibility, far: 10 },
				},
			} );
			const occluded = GenerateWgsl( mesh, scene.Scene, scene.Camera );

			expect( occluded.Fragment ).toContain( "textureSample" );
			expect( occluded.Fragment ).toContain( "257" );
			lit.lightMap = atlas;
			const getGI = ( lit.contextNode?.value as {
				getGI: () => unknown
			} ).getGI;

			expect( getGI() ).toBeNull();
			scene.SetProbeLighting( undefined );
			expect( lit.contextNode ).toBe( previous );
		} finally {
			scene.SetProbeLighting( undefined );
			scene.ForgetMaterial( lit );
			scene.ForgetMaterial( unlit );
			mesh.removeFromParent();
			geometry.dispose();
			lit.dispose();
			unlit.dispose();
			atlas.dispose();
			visibility.dispose();
		}
	},
);

it( "rejects invalid probe indices and nonpositive spacing", () => {
	const scene = new CsScene();
	const material = new MeshStandardNodeMaterial();
	const atlas = new DataTexture( new Uint8Array( 16 ), 4, 1 );

	try {
		for ( const index of [0.5, -1, 4] ) {
			expect( () => InterpolateProbeAtlasNode(
				atlas, [1, 1, 1], 1, vec3( 0 ), index,
			) ).toThrow( "Invalid probe coefficient index" );
		}
		scene.Shaded( material );
		expect( () => scene.SetProbeLighting( {
			atlas,
			field: {
				size: [1, 1, 1], band: 1, origin: new Vector3(),
				spacing: new Vector3( 1, 0, 1 ),
			},
		} ) ).toThrow( "Probe spacing must be finite and positive" );
	} finally {
		scene.SetProbeLighting( undefined );
		scene.ForgetMaterial( material );
		material.dispose();
		atlas.dispose();
	}
} );
