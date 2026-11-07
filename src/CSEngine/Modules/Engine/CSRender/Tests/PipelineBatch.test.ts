/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import {
	BoxGeometry,
	MeshLambertMaterial,
	MeshLambertNodeMaterial,
	PerspectiveCamera,
	Scene,
} from "three/webgpu";
import { CsInstances } from "../Source/CsInstances";
import { CsScene } from "../Source/CsScene";
import { GpuInstanceTable } from "../Source/GpuInstanceTable";
import { GpuInstanceUpload } from "../Source/GpuInstanceUpload";
import { PipelineBatch, ShouldBatch } from "../Source/PipelineBatch";

describe( "one submit for every pooled mesh", () => {
	it( "batches on WebGPU only", () => {
		expect( ShouldBatch( "WebGPU" ) ).toBe( false );
		expect( ShouldBatch( "WebGL2" ) ).toBe( false );
		expect( ShouldBatch( "WebGL1" ) ).toBe( false );
	} );

	it( "draws each pool's visible slots from one buffer", () => {
		const view = new CsScene();
		const upload = new GpuInstanceUpload( "storage", new GpuInstanceTable( 64 ) );
		const batch = new PipelineBatch(
			view.Scene,
			upload,
			view.Arena,
			view.Commands,
		);
		const camera = new PerspectiveCamera( 50, 1, 0.1, 100 );

		camera.position.set( 0, 0, 10 );
		camera.lookAt( 0, 0, 0 );
		const box = new CsInstances(
			view.Scene,
			new BoxGeometry(),
			new MeshLambertNodeMaterial(),
			4,
			upload,
		);
		const plain = new CsInstances(
			view.Scene,
			new BoxGeometry(),
			new MeshLambertMaterial(),
			32,
			upload,
		);
		const unused = new CsInstances(
			new Scene(),
			new BoxGeometry(),
			new MeshLambertNodeMaterial(),
		);

		box.Adopt( view.Arena );
		plain.Adopt( view.Arena );
		box.CopySlots( new Uint32Array( 4 ), 0 );
		for ( let i = 0; i < 20; i++ ) {
			plain.Add( i, [ i, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ] );
		}
		box.Add( 100, [ 0, 0, 0, 0, 0, 0, 1 ], [ 1, 0, 0 ] );
		box.Flush();
		plain.Flush();
		box.Cull( camera );
		plain.Cull( camera );
		batch.SetPools( [ box ], 1 );
		batch.SetPools( [ box, plain, unused ], 3 );
		batch.Mesh.onBeforeRender!(
			{} as never,
			{} as never,
			camera,
			{} as never,
			{} as never,
			{} as never,
		);
		expect( ( box.Mesh.userData as { cseCovered?: boolean; } ).cseCovered )
			.toBe( true );
		expect( batch.Mesh.visible ).toBe( true );
		expect( batch.Mesh.count ).toBe( 21 );
		expect( batch.Commands.Count ).toBe( 2 );
		expect( batch.Commands.Bases[0] ).toBe( 0 );
		expect( batch.Commands.Bases[1] ).toBe( 1 );
		expect( batch.Commands.InstanceTotal ).toBe( 21 );
		const seen: number[] = [];
		const draw = {
			drawIndexed: (
				_count: number,
				_instances: number,
				_first: number,
				_base: number,
				firstInstance: number,
			) => {
				seen.push( firstInstance );
			},
		};
		batch.Commands.DrawIndexed( draw );
		expect( seen ).toEqual( [ 0, 1 ] );
		batch.Mesh.onBeforeRender!(
			{} as never,
			{} as never,
			camera,
			{} as never,
			{} as never,
			{} as never,
		);
		expect( view.Arena.Generation ).toBeGreaterThan( 0 );
		const based = { multiDrawElementsInstancedBaseVertexBaseInstanceWEBGL: () => undefined };
		let draws = 0;

		based.multiDrawElementsInstancedBaseVertexBaseInstanceWEBGL = () => {
			draws++;
		};
		batch.Commands.Issue( based );
		expect( draws ).toBe( 1 );
		const quiet = new CsInstances(
			view.Scene,
			new BoxGeometry(),
			new MeshLambertNodeMaterial(),
			4,
			upload,
		);

		quiet.Adopt( view.Arena );
		batch.SetPools( [ quiet, unused ], 2 );
		batch.Prepare( camera );
		expect( batch.Mesh.visible ).toBe( true );
		expect( batch.Mesh.count ).toBe( 1 );
		expect( batch.Commands.Count ).toBe( 0 );
		expect( ( quiet.Mesh.userData as { cseCovered?: boolean; } ).cseCovered )
			.toBe( false );
	} );
} );
