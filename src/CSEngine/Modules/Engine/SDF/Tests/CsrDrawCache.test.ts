/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, describe, expect, it, vi } from "vitest";
import {
	ArrayCamera, BatchedMesh, BoxGeometry, BufferAttribute, BufferGeometry,
	Matrix4, MeshLambertNodeMaterial, PerspectiveCamera, WebGPUCoordinateSystem,
	type Camera, type Material,
} from "three/webgpu";
import { CsSdfDrawBatch } from "../Source/Csr/CsSdfDrawBatch";

interface Draw {
	_updateDrawParameters( camera: Camera, geometry: BufferGeometry, material: Material ): void;
	_multiDrawCount: number;
	_multiDrawBytesPerElement: number;
	_multiDrawStarts: Int32Array;
	_multiDrawCounts: Int32Array;
	_indirectTexture: { version: number; image: { data: Uint32Array; }; };
}

const Hooks = BatchedMesh.prototype as unknown as Draw;
const State = ( mesh: BatchedMesh ): Draw => mesh as unknown as Draw;
const CameraAt = ( x = 0 ) => {
	const camera = new PerspectiveCamera( 50, 1, 0.1, 100 );

	camera.position.set( x, 2, 10 );
	camera.lookAt( x, 0, 0 );
	camera.updateMatrixWorld( true );
	return camera;
};

function Pair( indexed = true ) {
	const cached = new CsSdfDrawBatch( 16, 256, 512, new MeshLambertNodeMaterial() );
	const reference = new BatchedMesh( 16, 256, 512, new MeshLambertNodeMaterial() );

	for ( const mesh of [ cached, reference ] ) {
		const shape = indexed ? new BoxGeometry() : new BoxGeometry().toNonIndexed();
		const geometry = mesh.addGeometry( shape );

		for ( const x of [ 0, -3, 1000 ] ) {
			mesh.setMatrixAt( mesh.addInstance( geometry ), new Matrix4().makeTranslation( x, 0, 0 ) );
		}
	}
	return { cached, reference };
}

function Prepare( mesh: BatchedMesh, camera: Camera, geometry = mesh.geometry ): void {
	mesh.updateMatrixWorld( true );
	State( mesh )._updateDrawParameters( camera, geometry, mesh.material );
}

function Snapshot( mesh: BatchedMesh ) {
	const s = State( mesh ),
		count = s._multiDrawCount;

	return { Count: count, Bytes: s._multiDrawBytesPerElement,
		Starts: Array.from( s._multiDrawStarts.slice( 0, count ) ),
		Counts: Array.from( s._multiDrawCounts.slice( 0, count ) ),
		Ids: Array.from( s._indirectTexture.image.data.slice( 0, count ) ) };
}

function Same( pair: ReturnType<typeof Pair>, camera: Camera ): void {
	Prepare( pair.cached, camera );
	Prepare( pair.reference, camera );
	expect( Snapshot( pair.cached ) ).toEqual( Snapshot( pair.reference ) );
}

afterEach( () => vi.restoreAllMocks() );

describe( "the SDF batch's culled and sorted view cache", () => {
	it( "reuses an unchanged view and restores the exact main/shadow lists", () => {
		const pair = Pair(),
			main = CameraAt(),
			shadow = CameraAt( 1000 );
		const base = vi.spyOn( Hooks, "_updateDrawParameters" );

		Same( pair, main );
		expect( Snapshot( pair.cached ).Count ).toBe( 2 );
		const calls = base.mock.calls.length;
		const version = State( pair.cached )._indirectTexture.version;

		Prepare( pair.cached, main );
		expect( base ).toHaveBeenCalledTimes( calls );
		expect( State( pair.cached )._indirectTexture.version ).toBe( version );
		Same( pair, shadow );
		expect( Snapshot( pair.cached ).Count ).toBe( 1 );
		const afterShadow = base.mock.calls.length;
		const shadowVersion = State( pair.cached )._indirectTexture.version;

		Prepare( pair.cached, main );
		expect( base ).toHaveBeenCalledTimes( afterShadow );
		expect( State( pair.cached )._indirectTexture.version ).toBeGreaterThan( shadowVersion );
		Prepare( pair.reference, main );
		expect( Snapshot( pair.cached ) ).toEqual( Snapshot( pair.reference ) );
		pair.cached.dispose();
		pair.reference.dispose();
	} );

	it( "invalidates every view after geometry, visibility, transforms and capacity change", () => {
		const changes: Array<( mesh: BatchedMesh ) => void> = [
			( mesh ) => {
				mesh.setVisibleAt( 1, false );
			},
			( mesh ) => {
				mesh.setGeometryAt( 0, new BoxGeometry( 2, 2, 2 ) );
			},
			( mesh ) => {
				mesh.setMatrixAt( 0, new Matrix4().makeTranslation( 10000, 0, 0 ) );
			},
			( mesh ) => {
				mesh.deleteInstance( 1 );
			},
			( mesh ) => {
				const extra = mesh.addGeometry( new BoxGeometry() );

				mesh.addInstance( extra );
				mesh.deleteGeometry( 0 );
				mesh.optimize();
			},
			( mesh ) => {
				mesh.setGeometrySize( 512, 1024 );
			},
			( mesh ) => {
				mesh.setInstanceCount( 32 );
			},
		];

		for ( const change of changes ) {
			const pair = Pair(),
				main = CameraAt(),
				shadow = CameraAt( 1000 );

			Same( pair, main );
			Same( pair, shadow );
			change( pair.cached );
			change( pair.reference );
			Same( pair, main );
			Same( pair, shadow );
			pair.cached.dispose();
			pair.reference.dispose();
		}
	} );

	it( "notices all camera and batch matrices while preserving frustum and depth order", () => {
		const changes: Array<( camera: PerspectiveCamera, mesh: BatchedMesh ) => void> = [
			( camera ) => {
				camera.projectionMatrix.elements[0]! *= 2;
			},
			( camera ) => {
				camera.position.x += 1; camera.updateMatrixWorld( true );
			},
			( camera ) => {
				camera.matrixWorld.elements[12]! += 1;
			},
			( _camera, mesh ) => {
				mesh.position.x += 1000;
			},
		];

		for ( const change of changes ) {
			const pair = Pair(),
				camera = CameraAt(),
				other = CameraAt();

			Prepare( pair.cached, camera );
			Prepare( pair.reference, other );
			change( camera, pair.cached );
			change( other, pair.reference );
			Prepare( pair.cached, camera );
			Prepare( pair.reference, other );
			expect( Snapshot( pair.cached ) ).toEqual( Snapshot( pair.reference ) );
			pair.cached.dispose();
			pair.reference.dispose();
		}
	} );

	it( "tracks material modes, sorting, culling, index width and wireframe vertex capacity", () => {
		const changes: Array<( mesh: BatchedMesh ) => void> = [
			( mesh ) => {
				mesh.material.transparent = true;
			},
			( mesh ) => {
				( mesh.material as MeshLambertNodeMaterial ).wireframe = true;
			},
			( mesh ) => {
				mesh.sortObjects = false;
			},
			( mesh ) => {
				mesh.perObjectFrustumCulled = false;
			},
			( mesh ) => {
				mesh.geometry.setIndex( new BufferAttribute( new Uint32Array( mesh.geometry.index!.array ), 1 ) );
			},
			( mesh ) => {
				mesh.geometry.setAttribute( "position", new BufferAttribute( new Float32Array( 65536 * 3 ), 3 ) );
			},
		];

		for ( let which = 0; which < changes.length; which++ ) {
			const change = changes[which]!;
			const pair = Pair(),
				camera = CameraAt();
			const base = vi.spyOn( Hooks, "_updateDrawParameters" );

			if ( which === changes.length - 1 ) {
				for ( const mesh of [ pair.cached, pair.reference ] ) {
					( mesh.material as MeshLambertNodeMaterial ).wireframe = true;
				}
			}
			Same( pair, camera );
			change( pair.cached );
			change( pair.reference );
			const calls = base.mock.calls.length;

			Prepare( pair.cached, camera );
			expect( base ).toHaveBeenCalledTimes( calls + 1 );
			Prepare( pair.reference, camera );
			expect( Snapshot( pair.cached ) ).toEqual( Snapshot( pair.reference ) );
			pair.cached.dispose();
			pair.reference.dispose();
			base.mockRestore();
		}
	} );

	it( "handles renderer depth conventions and alternate draw geometry", () => {
		const pair = Pair(),
			camera = CameraAt();

		Same( pair, camera );
		camera.coordinateSystem = WebGPUCoordinateSystem;
		camera.updateProjectionMatrix();
		Same( pair, camera );
		( camera as unknown as { _reversedDepth: boolean; } )._reversedDepth = true;
		camera.updateProjectionMatrix();
		Same( pair, camera );
		Prepare( pair.cached, camera, pair.cached.geometry.clone() );
		Prepare( pair.reference, camera, pair.reference.geometry.clone() );
		expect( Snapshot( pair.cached ) ).toEqual( Snapshot( pair.reference ) );
		pair.cached.dispose();
		pair.reference.dispose();
	} );

	it( "bounds camera retention and keeps recently used views through eviction", () => {
		const pair = Pair(),
			cameras = Array.from( { length: 9 }, ( _, i ) => CameraAt( i ) );
		const base = vi.spyOn( Hooks, "_updateDrawParameters" );

		for ( const camera of cameras.slice( 0, 8 ) ) {
			Same( pair, camera );
		}
		Prepare( pair.cached, cameras[0]! );
		Same( pair, cameras[8]! );
		expect( pair.cached.CachedViews ).toBe( 8 );
		const calls = base.mock.calls.length;

		Prepare( pair.cached, cameras[0]! );
		expect( base ).toHaveBeenCalledTimes( calls );
		Prepare( pair.cached, cameras[1]! );
		expect( base ).toHaveBeenCalledTimes( calls + 1 );
		pair.cached.dispose();
		expect( pair.cached.CachedViews ).toBe( 0 );
		pair.reference.dispose();
	} );

	it( "falls back for array cameras, custom sorting and fully static lists", () => {
		const pair = Pair(),
			camera = CameraAt();

		Same( pair, camera );
		Same( pair, new ArrayCamera( [ camera, CameraAt( 1000 ) ] ) );
		Same( pair, camera );
		pair.cached.setCustomSort( ( list ) => {
			list.reverse();
		} );
		pair.reference.setCustomSort( ( list ) => {
			list.reverse();
		} );
		Same( pair, camera );
		pair.cached.setCustomSort( null );
		pair.reference.setCustomSort( null );
		Same( pair, camera );
		pair.cached.dispose();
		pair.reference.dispose();
		const staticPair = Pair();

		for ( const mesh of [ staticPair.cached, staticPair.reference ] ) {
			mesh.sortObjects = false;
			mesh.perObjectFrustumCulled = false;
		}
		Same( staticPair, camera );
		Same( staticPair, camera );
		expect( staticPair.cached.CachedViews ).toBe( 0 );
		staticPair.cached.dispose();
		staticPair.reference.dispose();
	} );

	it( "accepts non-indexed and empty geometry, and clears views when copied", () => {
		const pair = Pair( false ),
			camera = CameraAt();

		Same( pair, camera );
		Same( pair, camera );
		const empty = new CsSdfDrawBatch( 2, 16, 32, new MeshLambertNodeMaterial() );

		Prepare( empty, camera );
		expect( Snapshot( empty ).Count ).toBe( 0 );
		expect( empty.CachedViews ).toBe( 1 );
		empty.copy( pair.reference );
		expect( empty.CachedViews ).toBe( 0 );
		Prepare( empty, camera );
		expect( Snapshot( empty ) ).toEqual( Snapshot( pair.reference ) );
		empty.dispose();
		pair.cached.dispose();
		pair.reference.dispose();
	} );
} );
