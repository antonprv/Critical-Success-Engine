/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { AnimationClip, BatchedMesh, BoxGeometry, BufferGeometry, Float32BufferAttribute, Group, InstancedMesh, Matrix3, Matrix4, Mesh, MeshStandardMaterial, Object3D, PointLight, Scene, SkinnedMesh, Texture, Vector3 } from "three/webgpu";
import { PrepareStaticModel } from "../Source/PrepareStaticModel";

const model = ( Root: Object3D ) => ( { Root, Animations: [] } );

describe( "static single-mesh model preparation", () => {
	it( "bakes descendants and the requested root scale without changing shared geometry, material or transforms", () => {
		const material = new MeshStandardMaterial( { map: new Texture() } );
		const geometry = new BoxGeometry();
		const mesh = new Mesh( geometry, material ),
			parent = new Group(),
			root = new Group();

		root.position.set( 70, 80, 90 ); root.rotation.y = 0.7; root.scale.set( 7, 8, 9 );
		parent.position.set( 1, 2, 3 ); parent.rotation.z = 0.4; parent.scale.set( 2, 1, 0.5 );
		mesh.position.set( -1, 0, 2 ); mesh.rotation.y = 0.2;
		root.add( parent.add( mesh ) );
		const before = Array.from( geometry.getAttribute( "position" ).array );
		const rootMatrix = root.matrix.clone(),
			childMatrix = mesh.matrix.clone(),
			worldMatrix = mesh.matrixWorld.clone();
		const disposed = vi.spyOn( material, "dispose" ),
			version = material.version;
		const prepared = PrepareStaticModel( model( root ), 1.5 )!;
		const expected = new Matrix4().makeScale( 1.5, 1.5, 1.5 )
			.multiply( new Matrix4().compose( parent.position, parent.quaternion, parent.scale ) )
			.multiply( new Matrix4().compose( mesh.position, mesh.quaternion, mesh.scale ) );
		const wanted = new Vector3().fromBufferAttribute( geometry.getAttribute( "position" ), 0 )
			.applyMatrix4( expected );
		const actual = new Vector3().fromBufferAttribute( prepared.Geometry.getAttribute( "position" ), 0 );

		expect( actual.distanceTo( wanted ) ).toBeLessThan( 0.000001 );
		const normal = new Vector3().fromBufferAttribute( geometry.getAttribute( "normal" ), 0 )
			.applyMatrix3( new Matrix3().getNormalMatrix( expected ) )
			.normalize();
		const preparedNormal = new Vector3().fromBufferAttribute( prepared.Geometry.getAttribute( "normal" ), 0 );

		expect( preparedNormal.distanceTo( normal ) ).toBeLessThan( 0.000001 );
		expect( prepared.Geometry ).not.toBe( geometry ); expect( prepared.Material ).toBe( material );
		expect( Array.from( geometry.getAttribute( "position" ).array ) ).toEqual( before );
		expect( root.matrix ).toEqual( rootMatrix ); expect( mesh.matrix ).toEqual( childMatrix ); expect( mesh.matrixWorld ).toEqual( worldMatrix );
		expect( geometry.boundingBox ).toBeNull(); expect( prepared.Geometry.boundingBox ).not.toBeNull();
		expect( prepared.Geometry.boundingSphere!.radius ).toBeGreaterThan( 0 );
		expect( material.version ).toBe( version );
		prepared.Geometry.dispose();
		expect( disposed ).not.toHaveBeenCalled(); expect( material.map ).toBeTruthy();
	} );

	it( "uses descendant manual matrices, ignores the mesh-root pose, and returns independent owned clones", () => {
		const mesh = new Mesh( new BoxGeometry(), new MeshStandardMaterial() ),
			root = new Group().add( mesh );

		mesh.matrixAutoUpdate = false; mesh.matrix.makeTranslation( 2, 3, 4 ); mesh.position.set( 90, 80, 70 );
		const first = PrepareStaticModel( model( root ) )!,
			second = PrepareStaticModel( model( root ) )!;

		expect( first.Geometry.boundingBox!.getCenter( new Vector3() ).toArray() ).toEqual( [ 2, 3, 4 ] );
		expect( second.Geometry ).not.toBe( first.Geometry );
		const rootMesh = new Mesh( new BoxGeometry(), new MeshStandardMaterial() );

		rootMesh.position.set( 20, 30, 40 );
		expect( PrepareStaticModel( model( rootMesh ) )!.Geometry.boundingBox!.getCenter( new Vector3() ).toArray() ).toEqual( [ 0, 0, 0 ] );
	} );

	it( "declines animated, hidden, manual-root, invalid-scale and empty models", () => {
		const root = new Group().add( new Mesh( new BoxGeometry(), new MeshStandardMaterial() ) );

		expect( PrepareStaticModel( { Root: root, Animations: [ new AnimationClip() ] } ) ).toBeNull();
		for ( const scale of [ 0, -1, Infinity, NaN ] ) {
			expect( PrepareStaticModel( model( root ), scale ) ).toBeNull();
		}
		root.matrixAutoUpdate = false; expect( PrepareStaticModel( model( root ) ) ).toBeNull();
		root.matrixAutoUpdate = true; root.children[0]!.visible = false;
		expect( PrepareStaticModel( model( root ) ) ).toBeNull();
		expect( PrepareStaticModel( model( new Group() ) ) ).toBeNull();
	} );

	it( "declines reflected, singular or nonfinite descendants and unsupported scene objects", () => {
		const mesh = new Mesh( new BoxGeometry(), new MeshStandardMaterial() ),
			root = new Group().add( mesh );

		mesh.scale.x = -1; expect( PrepareStaticModel( model( root ) ) ).toBeNull();
		mesh.scale.x = 0; expect( PrepareStaticModel( model( root ) ) ).toBeNull();
		mesh.scale.x = 1; mesh.position.x = Infinity; expect( PrepareStaticModel( model( root ) ) ).toBeNull();
		expect( PrepareStaticModel( model( new Group().add( new PointLight() ) ) ) ).toBeNull();
	} );

	it( "declines multiple draws, skinning, instancing, batching, multiple materials and morphs", () => {
		const geometry = new BoxGeometry(),
			material = new MeshStandardMaterial();

		expect( PrepareStaticModel( model( new Group().add( new Mesh( geometry, material ), new Mesh( geometry, material ) ) ) ) ).toBeNull();
		for ( const mesh of [ new SkinnedMesh( geometry, material ), new InstancedMesh( geometry, material, 2 ), new BatchedMesh( 2, 24, 36, material ), new Mesh( geometry, [ material ] ) ] ) {
			expect( PrepareStaticModel( model( mesh ) ) ).toBeNull();
		}
		geometry.morphAttributes["position"] = [ new Float32BufferAttribute( new Float32Array( 72 ), 3 ) ];
		expect( PrepareStaticModel( model( new Mesh( geometry, material ) ) ) ).toBeNull();
	} );

	it( "declines missing or malformed positions and accepts an ordinary Object3D parent", () => {
		const geometry = new BufferGeometry(),
			material = new MeshStandardMaterial(),
			mesh = new Mesh( geometry, material );

		expect( PrepareStaticModel( model( mesh ) ) ).toBeNull();
		geometry.setAttribute( "position", new Float32BufferAttribute( [ 0, 0, 1, 1, 2, 2 ], 2 ) );
		expect( PrepareStaticModel( model( mesh ) ) ).toBeNull();
		geometry.setAttribute( "position", new Float32BufferAttribute( [ 0, 0, 0, 1, 0, 0 ], 3 ) );
		expect( PrepareStaticModel( model( mesh ) ) ).toBeNull();
		expect( PrepareStaticModel( model( new Object3D().add( new Mesh( new BoxGeometry(), material ) ) ) ) ).not.toBeNull();
		expect( PrepareStaticModel( model( new Scene().add( new Mesh( new BoxGeometry(), material ) ) ) ) ).not.toBeNull();
	} );

	it( "declines draw state that geometry and a surface material cannot represent", () => {
		const make = () => new Mesh( new BoxGeometry(), new MeshStandardMaterial() );
		const layered = make(),
			ordered = make(),
			depth = make(),
			distance = make();

		layered.layers.set( 2 ); ordered.renderOrder = 3;
		depth.customDepthMaterial = new MeshStandardMaterial(); distance.customDistanceMaterial = new MeshStandardMaterial();
		for ( const mesh of [ layered, ordered, depth, distance ] ) {
			expect( PrepareStaticModel( model( mesh ) ) ).toBeNull();
		}
	} );
} );
