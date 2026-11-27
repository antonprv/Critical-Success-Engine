// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { BufferGeometry, Float32BufferAttribute, Group, Mesh } from "three/webgpu";
import { ModelCollisionPoints } from "../Source/ModelCollisionPoints";

it( "uses indexed geometry from visible descendants in model local space", () => {
	const geometry = new BufferGeometry();
	geometry.setAttribute( "position", new Float32BufferAttribute( [
		0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 99, 99, 99,
	], 3 ) );
	geometry.setIndex( [0, 1, 2, 0, 2, 3] );
	const mesh = new Mesh( geometry );
	const hidden = new Mesh( geometry );
	const group = new Group();
	const root = new Group();
	root.position.set( 100, 200, 300 );
	group.position.set( 2, 3, 4 );
	mesh.scale.set( 2, 3, 4 );
	hidden.visible = false;
	hidden.position.x = 500;
	root.add( group.add( mesh, hidden ) );

	expect( ModelCollisionPoints( { Root: root, Animations: [] } ) ).toEqual( [
		2, 3, 4, 4, 3, 4, 2, 6, 4, 2, 3, 8,
	] );
	expect( geometry.getAttribute( "position" ).getX( 1 ) ).toBe( 1 );
	expect( mesh.matrixWorld.elements[12] ).toBe( 0 );
} );
