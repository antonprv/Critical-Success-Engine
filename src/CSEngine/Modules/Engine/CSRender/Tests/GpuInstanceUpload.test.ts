/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import {
	BoxGeometry,
	BufferGeometry,
	MeshLambertMaterial,
	MeshLambertNodeMaterial,
	MeshPhysicalNodeMaterial,
	PerspectiveCamera,
	Scene,
	Sphere,
	Texture,
	Vector3,
	type InstancedBufferAttribute,
} from "three/webgpu";
import {
	CsInstances,
	CsScene,
	GenerateGlsl,
	GenerateWgsl,
	GpuInstanceFloats,
	GpuInstanceTable,
	GpuInstanceUpload,
	InstanceUploadKind,
} from "../Source/Index";
import { normalView } from "three/tsl";

const Pose = [ 1, 2, 3, 0, 0, 0, 1 ];

describe( "the instance table on the GPU", () => {
	it.each( [ "storage", "texture" ] as const )( "keeps authored %s tangent frames on the table through pool growth", kind => {
		const view = new CsScene(),
			upload = new GpuInstanceUpload( kind ),
			geometry = new BoxGeometry();
		geometry.computeTangents();
		const material = new MeshPhysicalNodeMaterial( { normalMap: new Texture() } );
		const pool = new CsInstances( view.Scene, geometry, material, 1, upload );
		pool.Add( 1, Pose, [ 1, 1, 1 ] ); pool.Flush();
		const compile = () => kind === "storage" ? GenerateWgsl( pool.Mesh, view.Scene, view.Camera ) : GenerateGlsl( pool.Mesh, view.Scene, view.Camera );
		expect( compile().Vertex ).toMatch( /tangentLocal = .*\*.*vec4/ );
		const custom = normalView.negate(); material.normalNode = custom;
		pool.Add( 2, Pose, [ 1, 1, 1 ] ); pool.Flush();
		expect( compile().Vertex ).toMatch( /tangentLocal = .*\*.*vec4/ );
		expect( material.normalNode ).toBe( custom );
		pool.Dispose(); upload.Dispose(); geometry.dispose(); material.normalMap!.dispose(); material.dispose();
	} );
	it.each( [ "storage", "texture" ] as const )( "keeps %s normals in the vertex pipeline and retains custom view-space normals", kind => {
		const view = new CsScene(),
			upload = new GpuInstanceUpload( kind );
		const material = new MeshPhysicalNodeMaterial();
		const pool = new CsInstances( view.Scene, new BoxGeometry(), material, 1, upload );
		pool.Add( 1, Pose, [ 1, 1, 1 ] ); pool.Flush();
		expect( material.normalNode ).toBeNull();
		const compile = () => kind === "storage" ? GenerateWgsl( pool.Mesh, view.Scene, view.Camera ) : GenerateGlsl( pool.Mesh, view.Scene, view.Camera );
		const shaders = compile();
		expect( shaders.Vertex ).toMatch( /normalLocal\s*=/ );
		expect( shaders.Vertex ).toMatch( /storage|texelFetch|textureLod/ );
		const custom = normalView.negate();
		const customMaterial = new MeshPhysicalNodeMaterial(); customMaterial.normalNode = custom;
		const customPool = new CsInstances( view.Scene, new BoxGeometry(), customMaterial, 1, upload );
		expect( customMaterial.normalNode ).toBe( custom );
		pool.Add( 2, Pose, [ 1, 1, 1 ] ); pool.Flush(); // Reattachment after pool growth.
		expect( material.normalNode ).toBeNull(); expect( compile().Vertex ).toMatch( /normalLocal\s*=/ );
		customPool.Dispose(); pool.Dispose(); upload.Dispose();
	} );
	it( "picks a storage buffer on WebGPU and a data texture otherwise", () => {
		expect( InstanceUploadKind( "WebGPU" ) ).toBe( "storage" );
		expect( InstanceUploadKind( "WebGL2" ) ).toBe( "texture" );
		expect( InstanceUploadKind( "WebGL1" ) ).toBe( "texture" );
	} );

	it( "uploads only the dirty span of a storage buffer", () => {
		const upload = new GpuInstanceUpload( "storage", new GpuInstanceTable( 4 ) );

		expect( upload.Claim( 0 ) ).toEqual( { Base: 0, Replaced: false } );
		expect( upload.Publish() ).toBeNull();
		const claimed = upload.Claim( 2 );

		expect( claimed ).toEqual( { Base: 0, Replaced: false } );
		expect( upload.Attribute!.array ).toBe( upload.Table.Data );
		upload.Table.Write( 1, [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 4, 5, 6, 1 ], [ 0.5, 0.25, 1 ], 0, 1 );
		const published = upload.Publish();

		expect( published ).toEqual( {
			Dirty: { Start: GpuInstanceFloats, Count: GpuInstanceFloats },
			Replaced: false,
		} );
		expect( upload.Attribute!.updateRanges ).toEqual( [
			{ start: GpuInstanceFloats, count: GpuInstanceFloats },
		] );
		expect( upload.Publish() ).toBeNull();
		upload.Dispose();
		expect( upload.Attribute ).toBeNull();
	} );

	it( "uploads the dirty rows of a float data texture and replaces it when the table grows", () => {
		const upload = new GpuInstanceUpload( "texture", new GpuInstanceTable( 1 ) );

		upload.Claim( 1 );
		const first = upload.Texture!;

		expect( first.image.width ).toBe( 10 );
		expect( first.image.data ).toBe( upload.Table.Data );
		upload.Table.Write( 0, [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ], 0, 1 );
		expect( upload.Publish()!.Replaced ).toBe( false );
		expect( upload.Texture!.updateRanges ).toEqual( [ { start: 0, count: 1 } ] );
		const grown = upload.Claim( 4 );

		expect( grown.Base ).toBe( 1 );
		expect( grown.Replaced ).toBe( true );
		expect( upload.Texture ).not.toBe( first );
		expect( upload.Texture!.image.height ).toBe( upload.Table.Capacity );
		upload.Dispose();
		expect( upload.Texture ).toBeNull();
	} );
} );

describe( "a pool writing the shared table", () => {
	it.each( [ "storage", "texture" ] as const )( "keeps %s occupant history through growth, compaction and reuse", kind => {
		const upload = new GpuInstanceUpload( kind, new GpuInstanceTable( 2 ) );
		const pool = new CsInstances( new Scene(), new BoxGeometry(), new MeshLambertNodeMaterial(), 2, upload );
		const slots = new Uint32Array( 4 );
		const row = ( local: number ): number[] => {
			pool.CopySlots( slots, 0 );
			const base = slots[local]! * GpuInstanceFloats;

			return [ upload.Table.Data[base + 12]!, upload.Table.Data[base + 28]! ];
		};

		pool.Add( 1, [ 1, 0, 0, 0, 0, 0, 1 ], [ 1, 0, 0 ] );
		pool.Add( 2, [ 2, 0, 0, 0, 0, 0, 1 ], [ 0, 1, 0 ] );
		pool.Flush();
		upload.Table.AdvanceFrame();
		pool.SetPose( 1, 20, 0, 0, 0, 0, 0, 1 );
		pool.Flush();
		pool.Add( 3, [ 3, 0, 0, 0, 0, 0, 1 ], [ 0, 0, 1 ] );
		pool.Flush();
		expect( row( 1 ) ).toEqual( [ 20, 2 ] );
		upload.Table.AdvanceFrame();
		upload.Publish();
		pool.SetPose( 2, 33, 0, 0, 0, 0, 0, 1 );
		pool.Flush();
		pool.Remove( 0 ); // The third entity moves into the first slot.
		pool.Flush();
		expect( row( 0 ) ).toEqual( [ 33, 3 ] );
		expect( row( 1 ) ).toEqual( [ 20, 20 ] );
		pool.Add( 4, [ 40, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ] );
		pool.Flush();
		expect( row( 2 ) ).toEqual( [ 40, 40 ] );
		pool.SetVisible( 0, false );
		pool.Flush();
		upload.Table.AdvanceFrame();
		pool.SetPose( 0, 30, 0, 0, 0, 0, 0, 1 );
		pool.SetVisible( 0, true );
		pool.Flush();
		expect( row( 0 ) ).toEqual( [ 30, 30 ] );
		pool.Dispose();
		upload.Dispose();
	} );

	it.each( [ "storage", "texture" ] as const )( "replaces the %s draw buffer after an early upload and preserves shadow selection", ( kind ) => {
		const upload = new GpuInstanceUpload( kind );
		const attach = vi.spyOn( upload, "Attach" );
		const material = new MeshLambertNodeMaterial();
		const pool = new CsInstances( new Scene(), new BoxGeometry(), material, 128, upload );
		const first = attach.mock.lastCall![2] as InstancedBufferAttribute;
		const oldDisposed = vi.fn();

		first.addEventListener( "dispose", oldDisposed );
		for ( let id = 0; id < 128; id++ ) {
			pool.Add( id, id === 0 ? [ 0, 0, 0, 0, 0, 0, 1 ] : [ 1000, 0, 0, 0, 0, 0, 1 ], [ 1, 0, 0 ] );
		}
		pool.Flush();
		// The GPU has already allocated the original 128-entry draw list.
		const allocations = new WeakMap<InstancedBufferAttribute, number>();
		const write = ( attribute: InstancedBufferAttribute ): void => {
			const capacity = allocations.get( attribute ) ?? attribute.array.byteLength;

			allocations.set( attribute, capacity );
			for ( const range of attribute.updateRanges ) {
				if ( ( range.start + range.count ) * 4 > capacity ) {
					throw new Error( `Write range does not fit in buffer size ${ capacity }` );
				}
			}
		};

		write( first );
		for ( let id = 128; id < 200; id++ ) {
			pool.Add( id, [ 1000, 0, 0, 0, 0, 0, 1 ], [ 1, 0, 0 ] );
		}
		pool.Flush();
		const current = attach.mock.lastCall![2] as InstancedBufferAttribute;

		expect( () => write( current ) ).not.toThrow();
		expect( current ).not.toBe( first );
		expect( first.array.byteLength ).toBe( 512 );
		expect( oldDisposed ).toHaveBeenCalledOnce();
		const camera = new PerspectiveCamera( 50, 1, 0.1, 40 );

		camera.position.set( 0, 0, 10 );
		camera.lookAt( 0, 0, 0 );
		camera.updateMatrixWorld();
		pool.Cull( camera );
		pool.Mesh.onBeforeRender!( {} as never, {} as never, camera, {} as never, {} as never, {} as never );
		expect( pool.Mesh.count ).toBe( 1 );
		const shadow = new PerspectiveCamera();

		pool.Mesh.onBeforeRender!( {} as never, {} as never, shadow, {} as never, {} as never, {} as never );
		expect( pool.Mesh.count ).toBe( 200 );
		pool.Mesh.onBeforeRender!( {} as never, {} as never, camera, {} as never, {} as never, {} as never );
		expect( pool.Mesh.count ).toBe( 1 );
		const disposed = vi.fn();

		current.addEventListener( "dispose", disposed );
		pool.Dispose();
		expect( disposed ).toHaveBeenCalledOnce();
		upload.Dispose();
	} );

	it.each( [ "storage", "texture" ] as const )( "keeps every pool's pending %s upload until the renderer consumes it", ( kind ) => {
		const upload = new GpuInstanceUpload( kind, new GpuInstanceTable( 8 ) );
		const scene = new Scene();
		const first = new CsInstances( scene, new BoxGeometry(), new MeshLambertNodeMaterial(), 2, upload );
		const last = new CsInstances( scene, new BoxGeometry(), new MeshLambertNodeMaterial(), 2, upload );

		first.Add( 1, Pose, [ 1, 0, 0 ] );
		last.Add( 2, Pose, [ 0, 1, 0 ] );
		first.Flush();
		last.Flush();
		const resource = kind === "storage" ? upload.Attribute! : upload.Texture!;
		const stride = kind === "storage" ? 1 : GpuInstanceFloats;
		const gpu = upload.Table.Data.slice();

		resource.clearUpdateRanges(); // The initial GPU allocation copied the whole array.
		first.SetPose( 0, 10, 20, 30, 0, 0, 0, 1 );
		last.SetPose( 0, 40, 50, 60, 0, 0, 0, 1 );
		first.Flush();
		last.Flush();
		for ( const range of resource.updateRanges ) {
			const start = range.start * stride;

			gpu.set( upload.Table.Data.subarray( start, start + range.count * stride ), start );
		}
		expect( Array.from( gpu.subarray( 12, 15 ) ) ).toEqual( [ 10, 20, 30 ] );
		expect( Array.from( gpu.subarray( 2 * GpuInstanceFloats + 12, 2 * GpuInstanceFloats + 15 ) ) ).toEqual( [ 40, 50, 60 ] );
		resource.clearUpdateRanges();
		last.SetPose( 0, 70, 80, 90, 0, 0, 0, 1 );
		last.Flush();
		expect( resource.updateRanges ).toEqual( [ { start: 2 * GpuInstanceFloats / stride, count: GpuInstanceFloats / stride } ] );
		first.Dispose();
		last.Dispose();
		upload.Dispose();
	} );

	it( "copies changed slots and the draw reads the storage buffer", () => {
		const scene = new Scene();
		const view = new CsScene();
		const upload = new GpuInstanceUpload( "storage", new GpuInstanceTable( 4 ) );
		const material = new MeshLambertNodeMaterial();
		const pool = new CsInstances( scene, new BoxGeometry(), material, 4, upload );

		pool.Add( 1, Pose, [ 1, 0, 0 ] );
		pool.Flush();
		const data = upload.Table.Data;

		expect( Array.from( data.subarray( 12, 16 ) ) ).toEqual( [ 1, 2, 3, 1 ] );
		expect( Array.from( data.subarray( 28, 32 ) ) ).toEqual( [ 1, 2, 3, 1 ] );
		expect( data[32] ).toBe( 1 );
		expect( data[36] ).toBe( pool.MaterialIndex );
		expect( upload.Materials.Get( pool.MaterialIndex ) ).toBe( material );
		expect( data[37] ).toBeCloseTo( Math.sqrt( 0.75 ) );
		expect( upload.Publish() ).toBeNull();
		expect( material.positionNode ).toBeTruthy();
		const shaders = GenerateWgsl( pool.Mesh, view.Scene, view.Camera );

		expect( shaders.Vertex ).toMatch( /storage|array<vec4/ );
		pool.SetColor( 0, [ 0, 1, 0 ] );
		pool.Flush();
		expect( data[33] ).toBe( 1 );
		pool.SetVisible( 0, false );
		pool.Flush();
		expect( data[12] ).toBe( 0 );
		pool.Add( 2, [ 4, 0, 0, 0, 0, 0, 1 ], [ 0, 0, 1 ] );
		pool.Remove( 0 );
		pool.Flush();
		expect( data[12] ).toBe( 4 );
		pool.Remove( 0 );
		pool.Flush();
		expect( upload.Table.Dirty() ).toBeNull();
		const wide = new GpuInstanceUpload( "storage", new GpuInstanceTable( 32 ) );
		const kept = new MeshLambertNodeMaterial();
		const growing = new CsInstances( scene, new BoxGeometry(), kept, 2, wide );

		growing.Add( 1, Pose, [ 1, 1, 1 ] );
		growing.Add( 2, Pose, [ 1, 1, 1 ] );
		const version = kept.version;
		const stored = wide.Attribute!.array;

		growing.Add( 3, Pose, [ 1, 1, 1 ] );
		expect( wide.Attribute!.array ).toBe( stored );
		expect( kept.version ).toBe( version + 1 );
	} );

	it( "draws the slots a camera can see and every shown slot for a shadow", () => {
		const scene = new Scene();
		const upload = new GpuInstanceUpload( "storage" );
		const material = new MeshLambertNodeMaterial();
		const pool = new CsInstances( scene, new BoxGeometry(), material, 4, upload );
		const camera = new PerspectiveCamera( 50, 1, 0.1, 40 );

		camera.position.set( 0, 0, 10 );
		camera.lookAt( 0, 0, 0 );
		pool.Add( 1, Pose, [ 1, 0, 0 ] );
		pool.Add( 2, [ 0, 80, 0, 0, 0, 0, 1 ], [ 0, 1, 0 ] );
		pool.Flush();
		pool.Select( camera );
		pool.Cull( camera );
		expect( pool.Mesh.count ).toBe( 2 );
		pool.Select( camera );
		expect( pool.Mesh.count ).toBe( 1 );
		expect( pool.Mesh.instanceMatrix.array[12] ).toBe( 1 );
		pool.Select( camera );
		expect( pool.Mesh.count ).toBe( 1 );
		const shadow = new PerspectiveCamera( 50, 1, 0.1, 40 );

		pool.Mesh.onBeforeRender!( {} as never, {} as never, shadow, {} as never, {} as never, {} as never );
		expect( pool.Mesh.count ).toBe( 2 );
		pool.SetVisible( 0, false );
		pool.Flush();
		expect( pool.Mesh.count ).toBe( 1 );
		pool.SetVisible( 1, false );
		pool.Flush();
		expect( pool.Mesh.count ).toBe( 0 );

		const plain = new CsInstances(
			scene,
			new BoxGeometry(),
			new MeshLambertMaterial(),
			2,
			upload,
		);

		plain.Add( 3, Pose, [ 1, 1, 1 ] );
		plain.Add( 4, Pose, [ 1, 1, 1 ] );
		plain.Add( 5, Pose, [ 1, 1, 1 ] );
		plain.Flush();
		plain.Cull( camera );
		plain.Select( camera );
		expect( plain.Mesh.count ).toBe( 3 );
		expect( plain.Mesh.instanceColor ).not.toBeNull();
	} );

	it( "keeps a render bundle while the draw list does not change", () => {
		const view = new CsScene();
		const upload = new GpuInstanceUpload( "storage" );
		const pool = new CsInstances(
			view.Scene,
			new BoxGeometry(),
			new MeshLambertNodeMaterial(),
			4,
			upload,
			view.StaticBundle,
		);
		const camera = new PerspectiveCamera( 50, 1, 0.1, 40 );

		camera.position.set( 0, 0, 10 );
		camera.lookAt( 0, 0, 0 );
		expect( pool.Mesh.parent ).toBe( view.StaticBundle );
		pool.Add( 1, Pose, [ 1, 0, 0 ] );
		pool.Add( 2, [ 0.2, 0, 0, 0, 0, 0, 1 ], [ 0, 1, 0 ] );
		pool.Add( 3, [ 0.4, 0, 0, 0, 0, 0, 1 ], [ 0, 0, 1 ] );
		pool.SetVisible( 1, false );
		pool.Flush();
		expect( pool.Redraw ).toBe( true );
		const version = view.StaticBundle.version;

		if ( pool.Redraw ) {
			view.StaticBundle.needsUpdate = true;
		}
		pool.Settle();
		expect( view.StaticBundle.version ).toBe( version + 1 );
		expect( pool.Mesh.static ).toBe( false );
		pool.SetColor( 0, [ 0, 1, 0 ] );
		pool.Flush();
		expect( pool.Redraw ).toBe( false );
		pool.Cull( camera );
		expect( pool.Redraw ).toBe( false );
		pool.Settle();
		expect( pool.Mesh.static ).toBe( true );
		pool.SetVisible( 1, true );
		pool.SetVisible( 2, false );
		pool.Flush();
		expect( pool.Redraw ).toBe( true );
		pool.Cull( camera );
		expect( pool.Redraw ).toBe( true );
		pool.Settle();
		expect( pool.Mesh.static ).toBe( false );
	} );

	it( "reads the data texture, keeps a prepared sphere, and rebuilds when the buffer grows", () => {
		const scene = new Scene();
		const view = new CsScene();
		const geometry = new BoxGeometry();

		geometry.boundingSphere = new Sphere( new Vector3(), 3 );
		const upload = new GpuInstanceUpload( "texture", new GpuInstanceTable( 1 ) );
		const material = new MeshLambertNodeMaterial();
		const pool = new CsInstances( scene, geometry, material, 1, upload );

		pool.Add( 1, Pose, [ 1, 1, 1 ] );
		pool.Flush();
		expect( upload.Table.Data[37] ).toBe( 3 );
		const glsl = GenerateGlsl( pool.Mesh, view.Scene, view.Camera );

		expect( glsl.Vertex ).toMatch( /texelFetch|textureLod/ );
		const version = material.version;

		pool.Add( 2, [ 0, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ] );
		expect( material.version ).toBe( version + 2 );
		pool.Flush();
		expect( upload.Table.Capacity ).toBeGreaterThan( 1 );
	} );

	it( "still uploads when the material has no node position", () => {
		const scene = new Scene();
		const upload = new GpuInstanceUpload( "storage" );
		const material = new MeshLambertMaterial();
		const geometry = new BufferGeometry();
		const pool = new CsInstances( scene, geometry, material, 2, upload );

		pool.Add( 1, Pose, [ 1, 0, 0 ] );
		pool.Flush();
		expect( "positionNode" in material ).toBe( false );
		expect( upload.Table.Data[12] ).toBe( 1 );
		expect( upload.Attribute!.updateRanges[0]!.count ).toBe( GpuInstanceFloats );
	} );
} );
