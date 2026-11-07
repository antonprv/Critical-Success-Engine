// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { PerspectiveCamera } from "three/webgpu";
import { ExtractPlanes, FrustumFloats, Outside } from "../Source/InstanceCull";

describe( "frustum planes", () => {
	it( "keeps a point in front and rejects one far outside", () => {
		const camera = new PerspectiveCamera( 50, 1, 0.1, 40 );

		camera.position.set( 0, 0, 10 );
		camera.lookAt( 0, 0, 0 );
		camera.updateProjectionMatrix();
		camera.updateMatrixWorld();
		const clip = camera.projectionMatrix.clone()
			.multiply( camera.matrixWorldInverse );
		const planes = new Float32Array( FrustumFloats );

		ExtractPlanes( clip.elements, planes );
		expect( Outside( planes, 0, 0, 0, 1 ) ).toBe( false );
		expect( Outside( planes, 0, 80, 0, 1 ) ).toBe( true );
	} );

	it( "normalises a zero row instead of dividing by it", () => {
		const planes = new Float32Array( FrustumFloats );

		ExtractPlanes( new Float32Array( 16 ), planes );
		expect( planes[0] ).toBe( 0 );
		expect( Number.isFinite( planes[3] ) ).toBe( true );
	} );
} );
