/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { BoxGeometry, Color, MeshBasicNodeMaterial, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, Scene, Texture } from "three/webgpu";
import * as Tsl from "three/tsl";
import { CsInstances, CsScene, GenerateGlsl, GenerateWgsl, GpuInstanceUpload, GpuMaterialFloats, GpuMaterialRegistry, GpuMaterialUpload } from "../Source/Index";

describe.each( [ "storage", "texture" ] as const )( "shared material parameters on %s", kind => {
	it( "changes clearcoat from zero without a pose write or a shader graph change", () => {
		const upload = new GpuInstanceUpload( kind ),
			scene = new CsScene();
		const material = new MeshPhysicalNodeMaterial( { clearcoat: 0, clearcoatRoughness: 0.2 } );
		const pool = new CsInstances( scene.Scene, new BoxGeometry(), material, 1, upload );

		pool.Add( 1, [ 0, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ] ); pool.Flush();
		expect( material.clearcoatNode ).toBeTruthy();
		expect( material.clearcoatRoughnessNode ).toBeTruthy();
		expect( material.useClearcoat ).toBe( true );
		const shaders = kind === "storage" ? GenerateWgsl( pool.Mesh, scene.Scene, scene.Camera ) : GenerateGlsl( pool.Mesh, scene.Scene, scene.Camera );

		expect( shaders.Fragment ).toMatch( /[Cc]learcoat/ );
		const shaderKey = material.customProgramCacheKey(),
			id = pool.MaterialIndex;

		material.clearcoat = 0.75; material.clearcoatRoughness = 0.65;
		const version = material.version;

		expect( upload.Publish() ).toBeNull();
		expect( upload.MaterialUpload.Data[id * 8 + 3] ).toBe( Math.fround( 0.75 ) );
		expect( upload.MaterialUpload.Data[id * 8 + 7] ).toBe( Math.fround( 0.65 ) );
		expect( material.version ).toBe( version );
		expect( material.customProgramCacheKey() ).toBe( shaderKey );
		pool.Add( 2, [ 2, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ] ); pool.Flush();
		expect( material.clearcoatNode ).toBeTruthy();
		material.clearcoat = 0; upload.Publish();
		expect( upload.MaterialUpload.Data[id * 8 + 3] ).toBe( 0 );
		pool.Dispose(); upload.Publish();
		expect( Array.from( upload.MaterialUpload.Data.slice( id * 8, id * 8 + 8 ) ) ).toEqual( new Array( 8 ).fill( 0 ) );
		upload.Dispose();
	} );

	it( "keeps custom and mapped clearcoat paths and unrelated Physical fields", () => {
		const upload = new GpuInstanceUpload( kind );
		const custom = new MeshPhysicalNodeMaterial( { ior: 1.8, transmission: 0.4 } );
		const node = Tsl.float( 0.4 ),
			roughness = Tsl.float( 0.8 );

		custom.clearcoatNode = node; custom.clearcoatRoughnessNode = roughness;
		const first = new CsInstances( new Scene(), new BoxGeometry(), custom, 1, upload );
		const mapped = new MeshPhysicalNodeMaterial();

		mapped.clearcoatMap = new Texture(); mapped.clearcoatRoughnessMap = new Texture();
		const second = new CsInstances( new Scene(), new BoxGeometry(), mapped, 1, upload );

		expect( custom.clearcoatNode ).toBe( node ); expect( custom.clearcoatRoughnessNode ).toBe( roughness );
		expect( custom.ior ).toBe( 1.8 ); expect( custom.transmission ).toBe( 0.4 );
		expect( mapped.clearcoatNode ).toBeNull(); expect( mapped.clearcoatRoughnessNode ).toBeNull();
		first.Dispose(); second.Dispose(); upload.Dispose();
	} );

	it( "publishes live scalars once per identity, retaining float32 precision and coalesced dirty rows", () => {
		const registry = new GpuMaterialRegistry(),
			gpu = new GpuMaterialUpload( kind, registry );
		const material = new MeshStandardNodeMaterial( { opacity: 0.3, roughness: 0.7, metalness: 0.4, emissive: new Color( 0.2, 0.4, 0.6 ), emissiveIntensity: 2 } );
		const owner = {},
			other = {},
			id = registry.Acquire( material, owner );

		registry.Acquire( material, other );
		expect( gpu.Publish() ).toBe( true );
		expect( Array.from( gpu.Data.slice( id * 8, id * 8 + 8 ) ) ).toEqual( Array.from( new Float32Array( [ 0.3, 0.7, 0.4, 0, 0.4, 0.8, 1.2, 0 ] ) ) );
		expect( gpu.Publish() ).toBe( false );
		const resource = gpu.Attribute ?? gpu.Texture!;
		const version = resource.version;

		material.opacity = 0.9;
		expect( gpu.Publish() ).toBe( true );
		expect( resource.version ).toBe( version + 1 );
		const second = registry.Acquire( new MeshBasicNodeMaterial(), {} );

		gpu.Publish();
		expect( resource.updateRanges ).toEqual( [ { start: kind === "storage" ? 8 : 1, count: kind === "storage" ? 16 : 2 } ] );
		expect( gpu.Data[second * 8 + 1] ).toBe( 1 );
		registry.Release( id, owner );
		expect( gpu.Publish() ).toBe( false );
		registry.Release( id, other );
		expect( gpu.Publish() ).toBe( true );
		expect( Array.from( gpu.Data.slice( id * 8, id * 8 + 8 ) ) ).toEqual( new Array( 8 ).fill( 0 ) );
		resource.clearUpdateRanges();
		registry.Acquire( material, owner );
		expect( gpu.Publish() ).toBe( true );
		expect( resource.updateRanges ).toHaveLength( 1 );
		expect( GpuMaterialFloats ).toBe( 8 );
		gpu.Dispose(); gpu.Dispose();
		expect( gpu.Attribute ).toBeNull(); expect( gpu.Texture ).toBeNull();
	} );

	it( "keeps old shader nodes live when a high, entirely zero row grows the resource", () => {
		const registry = new GpuMaterialRegistry(),
			gpu = new GpuMaterialUpload( kind, registry );
		const original = new MeshStandardNodeMaterial();
		const id = registry.Acquire( original, {} );

		gpu.Publish();
		const node = gpu.ReadNode( id, 0 );
		const old = gpu.Attribute ?? gpu.Texture!;
		const disposed = vi.fn();

		if ( gpu.Texture ) {
			gpu.Texture.addEventListener( "dispose", disposed );
		}
		for ( let i = 0; i < 40; i++ ) {
			registry.Acquire( new MeshStandardNodeMaterial( { opacity: 0, roughness: 0 } ), {} );
		}
		expect( gpu.Publish() ).toBe( true );
		expect( gpu.Attribute ?? gpu.Texture ).not.toBe( old );
		expect( gpu.Data[id * 8] ).toBe( 1 );
		expect( gpu.Data.length ).toBeGreaterThan( 40 * 8 );
		expect( node ).toBeTruthy();
		expect( gpu.ReadNode( 40, 1 ) ).toBeTruthy();
		if ( kind === "texture" ) {
			expect( disposed ).toHaveBeenCalledOnce();
		}
		gpu.Dispose();
	} );

	it( "shares one resource, publishes without instance writes, and releases only the owning upload", () => {
		const root = new GpuInstanceUpload( kind ),
			child = root.Pooled;
		const material = new MeshStandardNodeMaterial(),
			first = {},
			second = {};
		const id = root.TakeMaterial( material, first );

		expect( child.TakeMaterial( material, second ) ).toBe( id );
		expect( child.MaterialUpload ).toBe( root.MaterialUpload );
		expect( root.Publish() ).toBeNull();
		material.roughness = 0.25;
		expect( root.Publish() ).toBeNull();
		expect( root.MaterialUpload.Data[id * 8 + 1] ).toBe( 0.25 );
		child.Dispose(); root.Publish();
		expect( root.MaterialUpload.Data[id * 8] ).toBe( 1 );
		root.FreeMaterial( first ); root.Publish();
		expect( root.MaterialUpload.Data[id * 8] ).toBe( 0 );
		root.Dispose();
		expect( root.MaterialUpload.Attribute ).toBeNull();
		expect( root.MaterialUpload.Texture ).toBeNull();
	} );

	it( "builds indexed scalar shader reads and preserves custom nodes, maps and Physical-specific fields", () => {
		const upload = new GpuInstanceUpload( kind ),
			scene = new CsScene();
		const material = new MeshStandardNodeMaterial();
		const pool = new CsInstances( scene.Scene, new BoxGeometry(), material, 1, upload );

		pool.Add( 1, [ 0, 0, 0, 0, 0, 0, 1 ], [ 1, 0, 0 ] ); pool.Flush();
		expect( material.opacityNode ).toBeTruthy(); expect( material.roughnessNode ).toBeTruthy();
		expect( material.metalnessNode ).toBeTruthy(); expect( material.emissiveNode ).toBeTruthy();
		const shaders = kind === "storage" ? GenerateWgsl( pool.Mesh, scene.Scene, scene.Camera ) : GenerateGlsl( pool.Mesh, scene.Scene, scene.Camera );

		expect( shaders.Fragment ).toMatch( kind === "storage" ? /array<\s*vec4/ : /texelFetch/ );
		pool.Add( 2, [ 1, 0, 0, 0, 0, 0, 1 ], [ 0, 1, 0 ] ); pool.Flush();
		const custom = new MeshStandardNodeMaterial();
		const opacity = Tsl.float( 0.4 );

		custom.opacityNode = opacity;
		custom.roughnessMap = new Texture(); custom.metalnessMap = new Texture(); custom.emissiveMap = new Texture();
		const other = new CsInstances( new Scene(), new BoxGeometry(), custom, 1, upload );

		expect( custom.opacityNode ).toBe( opacity );
		expect( custom.roughnessNode ).toBeNull(); expect( custom.metalnessNode ).toBeNull(); expect( custom.emissiveNode ).toBeNull();
		other.Dispose(); pool.Dispose(); upload.Dispose();
	} );
} );
