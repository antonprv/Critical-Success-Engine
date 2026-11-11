/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import WGSLNodeBuilder from "three/src/renderers/webgpu/nodes/WGSLNodeBuilder.js";
import {
	BoxGeometry, MeshLambertNodeMaterial, Scene, WebGPURenderer,
	type Camera, type DataTexture, type Mesh, type StorageBufferAttribute,
} from "three/webgpu";
import {
	CsInstances, CsScene, GpuInstanceTable, GpuInstanceUpload,
} from "../Source/Index";
import { PipelineBatch } from "../Source/PipelineBatch";

interface Binding {
	attribute?: StorageBufferAttribute;
	textureNode?: { value: DataTexture; };
	texture?: DataTexture;
	update?(): boolean;
}

/** Retain the actual compiled binding, as a cached pipeline does. */
function Compile( mesh: Mesh, view: CsScene, upload: GpuInstanceUpload ): Binding {
	const renderer = new WebGPURenderer( {
		canvas: { style: {}, width: 1, height: 1,
			addEventListener: () => undefined, removeEventListener: () => undefined,
		} as unknown as HTMLCanvasElement,
	} );

	( renderer as unknown as { _bindings: unknown; } )._bindings = undefined;
	( renderer as unknown as { hasFeature(): boolean; } ).hasFeature = () => false;
	( renderer as unknown as { hasCompatibility(): boolean; } ).hasCompatibility = () => true;
	const builder = new WGSLNodeBuilder( mesh, renderer ) as unknown as {
		scene: Scene; camera: Camera; material: unknown; lightsNode: unknown;
		build(): void; getBindings(): { bindings: Binding[]; }[];
	};

	builder.scene = view.Scene;
	builder.camera = view.Camera;
	builder.material = mesh.material;
	builder.lightsNode = renderer.lighting.getNode( view.Scene ).setLights( [] );
	builder.build();
	return builder.getBindings().flatMap( ( group ) => group.bindings )
		.find(
			( binding ) => binding.attribute?.array === upload.Table.Data
			|| binding.textureNode?.value === upload.Texture,
		)!;
}

describe( "cached instance bindings after another pool grows the table", () => {
	it.each( [ "storage", "texture" ] as const )( "retargets the existing %s binding without replacing material graphs", ( kind ) => {
		const view = new CsScene(),
			scene = new Scene();
		const upload = new GpuInstanceUpload( kind, new GpuInstanceTable( 4 ) );
		const material = new MeshLambertNodeMaterial();
		const first = new CsInstances( scene, new BoxGeometry(), material, 2, upload );

		first.Add( 1, [ 0, 0, 0, 0, 0, 0, 1 ], [ 1, 0, 0 ] );
		first.Flush();
		const binding = Compile( first.Mesh, view, upload );
		const graph = material.positionNode,
			color = material.colorNode;
		const old = kind === "storage" ? upload.Attribute : upload.Texture;

		expect( binding ).toBeDefined();
		const other = new CsInstances( scene, new BoxGeometry(),
			new MeshLambertNodeMaterial(), 8, upload );

		expect( kind === "storage" ? upload.Attribute : upload.Texture ).not.toBe( old );
		if ( kind === "storage" ) {
			expect( binding.attribute ).toBe( upload.Attribute );
		} else {
			expect( binding.textureNode!.value ).toBe( upload.Texture );
			binding.update!();
			expect( binding.texture ).toBe( upload.Texture );
		}
		first.SetPose( 0, 0, 0, 0, 0, 0.6, 0, 0.8 );
		first.Flush();
		const data = kind === "storage"
			? binding.attribute!.array : binding.texture!.image.data;

		expect( data ).toBe( upload.Table.Data );
		expect( data![0] ).toBeCloseTo( 0.28 );
		expect( material.positionNode ).toBe( graph );
		expect( material.colorNode ).toBe( color );
		first.Dispose();
		other.Dispose();
		upload.Dispose();
	} );
	it( "retargets a previously compiled combined draw too", () => {
		const view = new CsScene();
		const upload = new GpuInstanceUpload( "storage", new GpuInstanceTable( 1 ) );

		upload.Claim( 1 );
		const batch = new PipelineBatch( view.Scene, upload, view.Arena, view.Commands );

		batch.Prepare( view.Camera );
		const binding = Compile( batch.Mesh, view, upload );

		expect( binding ).toBeDefined();
		upload.Claim( 4 );
		expect( binding.attribute ).toBe( upload.Attribute );
		upload.Dispose();
	} );
} );
