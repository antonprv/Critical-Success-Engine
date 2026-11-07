/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import {
	BoxGeometry,
	BufferGeometry,
	Float32BufferAttribute,
	MeshLambertNodeMaterial,
	Scene,
} from "three/webgpu";
import { CsInstances } from "../Source/CsInstances";
import { MeshArena } from "../Source/MeshArena";
import { MultiDrawList } from "../Source/MultiDrawList";

describe( "the shared mesh buffer", () => {
	it( "packs meshes into one index buffer, including a mesh with no index or normal", () => {
		const arena = new MeshArena();
		const empty = arena.Add( new BufferGeometry() );

		expect( empty ).toEqual( {
			VertexBase: 0,
			VertexCount: 0,
			IndexStart: 0,
			IndexCount: 0,
		} );
		const bare = new BufferGeometry();

		bare.setAttribute(
			"position",
			new Float32BufferAttribute( [ 0, 0, 0, 1, 0, 0, 0, 1, 0 ], 3 ),
		);
		const first = arena.Add( bare );
		const box = new BoxGeometry();
		const second = arena.Add( box );
		const third = arena.Add( box );

		expect( first.VertexBase ).toBe( 0 );
		expect( first.IndexCount ).toBe( 3 );
		expect( arena.Indices[first.IndexStart] ).toBe( 0 );
		expect( arena.Normals[0] ).toBe( 0 );
		expect( second.VertexBase ).toBe( 3 );
		expect( third.VertexBase ).toBe( second.VertexBase + second.VertexCount );
		expect( arena.Indices[third.IndexStart] ).toBe(
			third.VertexBase + box.getIndex()!.getX( 0 ),
		);
		expect( arena.Positions.length ).toBe( arena.Normals.length );
		expect( arena.VertexCount ).toBe( third.VertexBase + third.VertexCount );
	} );

	it( "adopts a pool once", () => {
		const arena = new MeshArena();
		const pool = new CsInstances(
			new Scene(),
			new BoxGeometry(),
			new MeshLambertNodeMaterial(),
		);

		pool.Adopt( arena );
		const span = pool.Span;

		pool.Adopt( arena );
		expect( pool.Span ).toBe( span );
		expect( span!.IndexCount ).toBeGreaterThan( 0 );
	} );
} );

describe( "a multi-draw of that buffer", () => {
	it( "issues one extension call, or one draw per span, and ignores empty spans", () => {
		const list = new MultiDrawList();
		const span = {
			VertexBase: 0,
			VertexCount: 3,
			IndexStart: 4,
			IndexCount: 6,
		};

		list.Issue( {} );
		list.Push( span, 1 );
		list.Issue( {} );
		list.Clear();
		list.Push( { ...span, IndexCount: 0 }, 2 );
		list.Push( span, 0 );
		expect( list.Count ).toBe( 0 );
		list.Push( span, 3 );
		list.Push( { ...span, IndexStart: 10 }, 1 );
		const multi = vi.fn();

		list.Issue( { multiDrawElementsInstancedWEBGL: multi } );
		expect( multi ).toHaveBeenCalledOnce();
		expect( multi.mock.calls[0]![8] ).toBe( 2 );
		expect( list.Offsets[0] ).toBe( 16 );
		const draw = vi.fn();

		list.Issue( { drawElementsInstanced: draw } );
		expect( draw ).toHaveBeenCalledTimes( 2 );
		expect( draw.mock.calls[1]![1] ).toBe( 6 );
		for ( let i = 0; i < 20; i++ ) {
			list.Push( span, 1 );
		}
		list.Clear();
		expect( list.Count ).toBe( 0 );
		list.Push( span, 1 );
		expect( list.Counts[0] ).toBe( 6 );
	} );
} );
