/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { BoxGeometry, DoubleSide, Material, MeshBasicMaterial, MeshBasicNodeMaterial, MeshLambertMaterial, MeshLambertNodeMaterial, MeshPhongMaterial, MeshPhongNodeMaterial, MeshPhysicalMaterial, MeshPhysicalNodeMaterial, MeshStandardMaterial, MeshStandardNodeMaterial, ObjectSpaceNormalMap, Scene, ShaderMaterial, Texture } from "three/webgpu";
import { float } from "three/tsl";
import { PrepareStaticModelMaterial, PreserveStaticModelSurface } from "../Source/PrepareStaticModelMaterial";
import { CsInstances } from "../Source/CsInstances";
import { GpuInstanceUpload } from "../Source/GpuInstanceUpload";
import { GpuInstanceFloats } from "../Source/GpuInstanceTable";
import { CsScene } from "../Source/CsScene";
import { GenerateGlsl, GenerateWgsl } from "../Source/Shaders";

describe( "static model draw materials", () => {
	it.each( [ MeshStandardMaterial, MeshStandardNodeMaterial, MeshPhysicalMaterial, MeshPhysicalNodeMaterial ] )( "declines object-space normal textures for %s without cloning", Type => {
		const source = new Type( { normalMap: new Texture(), normalMapType: ObjectSpaceNormalMap } );
		const clone = vi.spyOn( source, "clone" );
		expect( PrepareStaticModelMaterial( source ) ).toBeNull();
		expect( clone ).not.toHaveBeenCalled();
		expect( source.normalMapType ).toBe( ObjectSpaceNormalMap );
		const texture = source.normalMap;
		source.normalMap = null;
		const prepared = PrepareStaticModelMaterial( source );
		expect( prepared ).not.toBeNull(); prepared!.dispose();
		source.dispose(); texture!.dispose();
	} );
	it( "converts every supported stock material and independently clones node materials", () => {
		for ( const Type of [ MeshBasicMaterial, MeshLambertMaterial, MeshPhongMaterial, MeshStandardMaterial, MeshPhysicalMaterial, MeshBasicNodeMaterial, MeshLambertNodeMaterial, MeshPhongNodeMaterial, MeshStandardNodeMaterial, MeshPhysicalNodeMaterial ] ) {
			const source = new Type( { color: 0x57a4de, side: DoubleSide, opacity: 0.4, transparent: true, vertexColors: true } );
			const map = new Texture(); source.map = map;
			const clone = PrepareStaticModelMaterial( source )!;
			expect( clone.isNodeMaterial ).toBe( true ); expect( clone ).not.toBe( source );
			expect( clone.uuid ).not.toBe( source.uuid );
			expect( clone.side ).toBe( DoubleSide ); expect( clone.opacity ).toBe( 0.4 );
			expect( clone.transparent ).toBe( true ); expect( clone.vertexColors ).toBe( true );
			const colored = clone as MeshBasicNodeMaterial;
			expect( colored.color ).toEqual( source.color ); expect( colored.color ).not.toBe( source.color );
			expect( colored.map ).toBe( map );
			colored.color.set( 0xff0000 ); expect( source.color.getHex() ).toBe( 0x57a4de );
			const disposed = vi.spyOn( map, "dispose" ); clone.dispose(); expect( disposed ).not.toHaveBeenCalled();
		}
	} );

	it( "retains physical scalars, texture references and independent mutable colours", () => {
		const source = new MeshPhysicalMaterial( { roughness: 0.3, metalness: 0.2, clearcoat: 0.8, clearcoatRoughness: 0.4, emissive: 0x123456, emissiveIntensity: 2, normalMap: new Texture(), roughnessMap: new Texture() } );
		const clone = PrepareStaticModelMaterial( source ) as MeshPhysicalNodeMaterial;
		expect( clone.roughness ).toBe( 0.3 ); expect( clone.metalness ).toBe( 0.2 );
		expect( clone.clearcoat ).toBe( 0.8 ); expect( clone.clearcoatRoughness ).toBe( 0.4 );
		expect( clone.emissiveIntensity ).toBe( 2 ); expect( clone.emissive ).toEqual( source.emissive );
		expect( clone.emissive ).not.toBe( source.emissive );
		expect( clone.normalMap ).toBe( source.normalMap ); expect( clone.roughnessMap ).toBe( source.roughnessMap );
	} );

	it( "declines custom classes, shader hooks, displacement and any custom shader node without allocation", () => {
		class Custom extends MeshStandardMaterial {
		}
		const shaderHook = new MeshStandardMaterial(); shaderHook.onBeforeCompile = () => {
		};
		const cacheHook = new MeshStandardMaterial(); cacheHook.customProgramCacheKey = () => "custom";
		const node = new MeshStandardNodeMaterial(); node.colorNode = float( 0.5 );
		const position = new MeshBasicNodeMaterial(); position.positionNode = float( 1 );
		for ( const source of [ new Material(), new Custom(), new ShaderMaterial(), shaderHook, cacheHook, new MeshStandardMaterial( { displacementMap: new Texture() } ), node, position ] ) {
			const cloned = vi.spyOn( source, "clone" ),
				disposed = vi.spyOn( source, "dispose" );
			expect( PrepareStaticModelMaterial( source ) ).toBeNull();
			expect( cloned ).not.toHaveBeenCalled(); expect( disposed ).not.toHaveBeenCalled();
		}
	} );

	it.each( [ "storage", "texture" ] as const )( "keeps %s draw clones and GPU row ownership separate from a borrowed asset", kind => {
		const source = new MeshStandardMaterial( { color: 0x4387ce, map: new Texture() } );
		const first = PrepareStaticModelMaterial( source )!,
			second = PrepareStaticModelMaterial( source )!;
		const upload = new GpuInstanceUpload( kind ),
			scene = new Scene();
		const geometry = new BoxGeometry();
		const draw = new CsInstances( scene, geometry, first, 1, upload, null, true );
		const other = new CsInstances( scene, geometry, second, 1, upload, null, true );
		const tableColor = first.colorNode;
		PreserveStaticModelSurface( first ); PreserveStaticModelSurface( second );
		expect( first.colorNode ).not.toBe( tableColor ); expect( first.colorNode ).not.toBe( second.colorNode );
		draw.Add( 1, [ 1, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ], 37 ); draw.Flush();
		other.Add( 2, [ 2, 0, 0, 0, 0, 0, 1 ], [ 0.5, 1, 1 ], 130 ); other.Flush();
		const view = new CsScene();
		const shader = kind === "storage" ? GenerateWgsl( draw.Mesh, scene, view.Camera ) : GenerateGlsl( draw.Mesh, scene, view.Camera );
		expect( shader.Vertex ).toContain( "normalLocal" );
		expect( shader.Fragment ).toMatch( /texture|sampler/ );
		expect( first.normalNode ).toBeNull();
		expect( upload.Materials.Count ).toBe( 2 );
		expect( upload.Table.Data[37 * GpuInstanceFloats + 36] ).toBe( draw.MaterialIndex );
		expect( upload.Table.Data[130 * GpuInstanceFloats + 36] ).toBe( other.MaterialIndex );
		const disposed = vi.spyOn( source, "dispose" ),
			textureDisposed = vi.spyOn( source.map!, "dispose" );
		draw.Dispose(); first.dispose(); expect( upload.Materials.Count ).toBe( 1 );
		expect( upload.Materials.Get( other.MaterialIndex ) ).toBe( second );
		other.Dispose(); second.dispose(); geometry.dispose(); upload.Dispose();
		expect( source.color.getHex() ).toBe( 0x4387ce ); expect( disposed ).not.toHaveBeenCalled();
		expect( textureDisposed ).not.toHaveBeenCalled();
	} );
} );
