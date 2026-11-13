/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, MeshBasicNodeMaterial, MeshStandardMaterial, ObjectSpaceNormalMap, PerspectiveCamera, Scene, ShaderMaterial, Texture } from "three/webgpu";
import { CreateStaticModelDraw } from "../Source/CreateStaticModelDraw";
import { CsInstances } from "../Source/CsInstances";
import { GpuInstanceUpload } from "../Source/GpuInstanceUpload";
import { GpuInstanceFloats } from "../Source/GpuInstanceTable";
import { GenerateGlsl, GenerateWgsl } from "../Source/Shaders";

const pose = [ 1, 2, 3, 0, 0, 0, 1 ];
const color: [number, number, number] = [ 1, 0.5, 0.25 ];
function fixture() {
	const geometry = new BoxGeometry(),
		material = new MeshBasicMaterial(),
		texture = new Texture();
	material.map = texture;
	const mesh: Mesh = new Mesh( geometry, material );
	const model = { Root: new Group(), Animations: [] };
	model.Root.add( mesh ); mesh.position.x = 2;
	return { model, mesh, geometry, material, texture };
}

describe( "owned static model draws", () => {
	it.each( [ "storage", "texture" ] as const )( "transforms authored tangent directions with the %s entity row", kind => {
		const f = fixture(),
			scene = new Scene(),
			upload = new GpuInstanceUpload( kind );
		f.geometry.computeTangents();
		const before = Array.from( f.geometry.getAttribute( "tangent" ).array );
		f.mesh.material = new MeshStandardMaterial( { normalMap: new Texture() } );
		const draw = CreateStaticModelDraw( f.model, scene, scene, upload, 7, 37, pose, color )!;
		const shader = ( kind === "storage" ? GenerateWgsl : GenerateGlsl )( draw.Pool.Mesh, scene, new PerspectiveCamera() );
		expect( shader.Vertex ).toMatch( /tangentLocal = .*\*.*vec4/ );
		expect( Array.from( f.geometry.getAttribute( "tangent" ).array ) ).toEqual( before );
		draw.Dispose(); upload.Dispose();
	} );
	it( "declines object-space normals without leaving geometry, a mesh, a lease or a row", () => {
		const f = fixture(),
			scene = new Scene(),
			upload = new GpuInstanceUpload( "storage" );
		const texture = new Texture(),
			material = new MeshStandardMaterial( { normalMap: texture, normalMapType: ObjectSpaceNormalMap } );
		f.mesh.material = material;
		const sourceDisposed = vi.spyOn( material, "dispose" ),
			textureDisposed = vi.spyOn( texture, "dispose" );
		const geometryDisposed = vi.spyOn( BoxGeometry.prototype, "dispose" );
		expect( CreateStaticModelDraw( f.model, scene, scene, upload, 1, 3, pose, color ) ).toBeNull();
		expect( geometryDisposed ).toHaveBeenCalledTimes( 1 ); expect( sourceDisposed ).not.toHaveBeenCalled(); expect( textureDisposed ).not.toHaveBeenCalled();
		expect( scene.children ).toHaveLength( 0 ); expect( upload.Materials.Count ).toBe( 0 );
		const owner = {}; upload.TakeEntitySlot( 3, owner ); upload.FreeEntitySlot( 3, owner );
		geometryDisposed.mockRestore(); sourceDisposed.mockRestore(); textureDisposed.mockRestore(); material.dispose(); texture.dispose(); upload.Dispose();
	} );
	it.each( [ "storage", "texture" ] as const )( "owns %s draw resources and releases its row exactly once", kind => {
		const f = fixture(),
			scene = new Scene(),
			parent = new Group(),
			upload = new GpuInstanceUpload( kind );
		scene.add( parent );
		const borrowed = [ f.geometry, f.material, f.texture ].map( x => {
			const fn = vi.fn(); x.addEventListener( "dispose", fn ); return fn;
		} );
		const draw = CreateStaticModelDraw( f.model, scene, parent, upload, 4, 37, pose, color, 2 )!;
		const mesh = draw.Pool.Mesh,
			geometry = mesh.geometry,
			material = mesh.material as MeshBasicNodeMaterial;
		const released = [ vi.fn(), vi.fn(), vi.fn() ];
		mesh.addEventListener( "dispose", released[0]! );
		geometry.addEventListener( "dispose", released[1]! );
		material.addEventListener( "dispose", released[2]! );
		expect( draw.Slot ).toBe( 0 ); expect( draw.Pool.EntitySlots ).toBe( true ); expect( draw.Pool.Count ).toBe( 1 );
		expect( mesh.parent ).toBe( parent ); expect( material.map ).toBe( f.texture ); expect( material.colorNode ).not.toBeNull();
		expect( geometry ).not.toBe( f.geometry ); expect( material ).not.toBe( f.material );
		expect( f.mesh.position.x ).toBe( 2 ); expect( f.geometry.boundingBox ).toBeNull();
		draw.Pool.Flush();
		const at = 37 * GpuInstanceFloats;
		expect( Array.from( upload.Table.Data.slice( at + 12, at + 15 ) ) ).toEqual( [ 1, 2, 3 ] );
		expect( upload.Materials.Get( draw.Pool.MaterialIndex ) ).toBe( material );
		upload.AdvanceFrame(); draw.Pool.SetPose( 0, 9, 2, 3, 0, 0, 0, 1 ); draw.Pool.Flush();
		expect( upload.Table.Data[at + 12] ).toBe( 9 ); expect( upload.Table.Data[at + 28] ).toBe( 1 );
		draw.Dispose(); draw.Dispose();
		expect( parent.children ).toHaveLength( 0 ); expect( upload.Materials.Count ).toBe( 0 );
		for ( const fn of released ) {
			expect( fn ).toHaveBeenCalledTimes( 1 );
		}
		for ( const fn of borrowed ) {
			expect( fn ).not.toHaveBeenCalled();
		}
		const owner = {}; upload.TakeEntitySlot( 37, owner ); draw.Dispose();
		expect( () => upload.TakeEntitySlot( 37, {} ) ).toThrow( /already/ );
		upload.FreeEntitySlot( 37, owner ); upload.Dispose(); f.geometry.dispose(); f.material.dispose(); f.texture.dispose();
	} );
	it( "rolls back duplicate and invalid claims without clearing the existing occupant", () => {
		const f = fixture(),
			scene = new Scene(),
			upload = new GpuInstanceUpload( "storage" );
		const first = CreateStaticModelDraw( f.model, scene, scene, upload, 1, 5, pose, color )!; first.Pool.Flush();
		const before = upload.Table.Data.slice();

		for ( const slot of [ 5, -1 ] ) {
			expect( () => CreateStaticModelDraw( f.model, scene, scene, upload, 2, slot, pose, color ) ).toThrow();
			expect( scene.children ).toEqual( [ first.Pool.Mesh ] ); expect( upload.Materials.Count ).toBe( 1 );
			expect( upload.Table.Data ).toEqual( before );
		}
		first.Dispose(); upload.Dispose();
	} );
	it( "releases a newly claimed row if pose initialization throws", () => {
		const f = fixture(),
			scene = new Scene(),
			upload = new GpuInstanceUpload( "storage" ),
			broken = [ ...pose ];
		broken.slice = () => {
			throw new Error( "pose failure" );
		};
		expect( () => CreateStaticModelDraw( f.model, scene, scene, upload, 1, 3, broken, color ) ).toThrow( "pose failure" );
		expect( scene.children ).toHaveLength( 0 ); expect( upload.Materials.Count ).toBe( 0 );
		const owner = {}; upload.TakeEntitySlot( 3, owner ); upload.FreeEntitySlot( 3, owner ); upload.Dispose();
	} );
	it( "rejects unsupported geometry or material before taking a row", () => {
		const f = fixture(),
			scene = new Scene(),
			upload = new GpuInstanceUpload( "texture" );
		f.mesh.visible = false;
		expect( CreateStaticModelDraw( f.model, scene, scene, upload, 1, 3, pose, color ) ).toBeNull();
		f.mesh.visible = true; f.mesh.material = new ShaderMaterial();
		const dispose = vi.spyOn( BoxGeometry.prototype, "dispose" );
		expect( CreateStaticModelDraw( f.model, scene, scene, upload, 1, 3, pose, color ) ).toBeNull();
		expect( dispose ).toHaveBeenCalledTimes( 1 ); dispose.mockRestore();
		expect( scene.children ).toHaveLength( 0 ); expect( upload.Materials.Count ).toBe( 0 );
		const owner = {}; upload.TakeEntitySlot( 3, owner ); upload.FreeEntitySlot( 3, owner ); upload.Dispose();
	} );
	it( "releases prepared geometry if material cloning throws", () => {
		const f = fixture(),
			scene = new Scene(),
			upload = new GpuInstanceUpload( "storage" );
		const clone = vi.spyOn( f.material, "clone" ).mockImplementation( () => {
			throw new Error( "clone failure" );
		} );
		const dispose = vi.spyOn( BoxGeometry.prototype, "dispose" );
		expect( () => CreateStaticModelDraw( f.model, scene, scene, upload, 1, 3, pose, color ) ).toThrow( "clone failure" );
		expect( dispose ).toHaveBeenCalledTimes( 1 ); expect( scene.children ).toHaveLength( 0 );
		clone.mockRestore(); dispose.mockRestore(); upload.Dispose();
	} );
	it.each( [ "Claim", "Attach" ] as const )( "removes constructor resources when %s fails", method => {
		const f = fixture(),
			scene = new Scene(),
			upload = new GpuInstanceUpload( "storage" );
		const fail = vi.spyOn( upload, method ).mockImplementation( () => {
			throw new Error( "constructor failure" );
		} );
		expect( () => CreateStaticModelDraw( f.model, scene, scene, upload, 1, 3, pose, color ) ).toThrow( "constructor failure" );
		expect( scene.children ).toHaveLength( 0 ); expect( upload.Materials.Count ).toBe( 0 );
		fail.mockRestore(); upload.Dispose();
	} );
	it( "removes an ordinary pool mesh if construction fails without an upload", () => {
		const scene = new Scene(),
			geometry = new BoxGeometry(),
			material = new MeshBasicMaterial();
		Object.defineProperty( geometry, "boundingSphere", { get: () => {
			throw new Error( "bounds failure" );
		} } );
		expect( () => new CsInstances( scene, geometry, material ) ).toThrow( "bounds failure" );
		expect( scene.children ).toHaveLength( 0 ); geometry.dispose(); material.dispose();
	} );
} );
