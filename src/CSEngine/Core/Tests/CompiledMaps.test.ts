import {
	CameraSectorMeshRenderer, CreateCompiledLevelMeshRenderer,
	ExpandCompiledLevelTriangles,
	ReadCompiledLevelGeometry,
} from "@cse/compiled-maps";
import { Encode } from "@cse/datastream";
import { expect, it, vi } from "vitest";
import { CsScene } from "@cse/render";

const geometry = {
	version: 1, levelId: "hall",
	positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2],
};

it( "preserves indexed lightmap UVs through triangle mesh projection", () => {
	const bytes = Encode( {
		...geometry, indices: [2, 0, 1], lightmapUvs: [0, 0, 1, 0, 0, 1],
	} );
	const mesh = CreateCompiledLevelMeshRenderer(
		ReadCompiledLevelGeometry( bytes, bytes.length ),
	).props.Mesh;
	expect( mesh ).toHaveProperty( "lightmapUvs", [0, 1, 0, 0, 1, 0] );
	const shaped = CsScene.Shaped( {
		Kind: "Triangles", Vertices: geometry.positions,
		LightmapUvs: [0, 1, 0, 0, 1, 0],
	} );
	expect( [...shaped.getAttribute( "uv1" ).array] ).toEqual( [0, 1, 0, 0, 1, 0] );
	shaped.dispose();
} );

it( "replaces a map mesh as the active camera crosses sector bounds", () => {
	const bytes = Encode( {
		...geometry, indices: [0, 1, 2, 2, 1, 0],
		lightmapUvs: [0, 0, 1, 0, 0, 1],
		visibility: [["room"], ["sealed"]], triangleSectors: ["room", "sealed"],
		sectorBounds: { room: { min: [-1, -1, -1], max: [1, 1, 1] } },
	} );
	const renderer = new CameraSectorMeshRenderer();
	renderer.Geometry = ReadCompiledLevelGeometry( bytes, bytes.length );
	expect( ExpandCompiledLevelTriangles( renderer.Geometry ) ).toEqual(
		[...geometry.positions, 0, 1, 0, 1, 0, 0, 0, 0, 0],
	);
	const hash = "1".repeat( 64 );
	renderer.Lightmap = {
		manifestUrl: "/hall.cselight", path: "hall.ktx2",
		expected: {
			solver: "raster", quality: "Preview",
			hashes: {
				geometry: hash, materials: hash, lights: hash, uv: hash,
				settings: hash,
			},
		},
	};
	const pose = { basis: "blender", transform: [0, 0, 0] };
	const render = {
		MainCamera: { GetPose: () => pose }, Spawn: vi.fn(), Remove: vi.fn(),
	};
	renderer.Entity = {
		Id: 12, Scale: [1, 1, 1], GetComponent: () => undefined,
		Transform: { ToFlat: () => [], Slot: 0 },
		Engine: {
			Render: render, Time: { RenderStep: 0 },
			World: { AddRenderable: vi.fn() },
		},
	} as unknown as typeof renderer.Entity;
	renderer.Awake();
	expect( renderer.Mesh ).toHaveProperty( "vertices", geometry.positions );
	expect( renderer.Mesh ).toHaveProperty( "lightmapUvs", [0, 0, 1, 0, 0, 1] );
	expect( renderer.Mesh ).toHaveProperty( "lightmap", renderer.Lightmap );
	renderer.Update();
	expect( render.Spawn ).toHaveBeenCalledTimes( 1 );
	pose.transform[0] = 1;
	renderer.Update();
	expect( render.Remove ).toHaveBeenCalledExactlyOnceWith( 12 );
	expect( render.Spawn ).toHaveBeenCalledTimes( 2 );
	expect( renderer.Mesh ).toHaveProperty(
		"vertices", [...geometry.positions, 0, 1, 0, 1, 0, 0, 0, 0, 0],
	);
	expect( renderer.Mesh ).toHaveProperty(
		"lightmapUvs", [0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 0, 0],
	);
	expect( renderer.Mesh ).toHaveProperty( "lightmap", renderer.Lightmap );
} );

it( "reads prepared triangles from a compiled level file", () => {
	const bytes = Encode( geometry );
	expect( ReadCompiledLevelGeometry( bytes, bytes.length ) ).toEqual( {
		LevelId: "hall",
		Positions: new Float32Array( geometry.positions ),
		Indices: new Uint32Array( geometry.indices ),
	} );
	expect( () => ReadCompiledLevelGeometry( bytes, bytes.length - 1 ) )
		.toThrow( "file size limit" );
} );

it( "rejects unsupported versions and invalid geometry", () => {
	for ( const [record, message] of [
		[{ ...geometry, version: 2 }, "version"],
		[{ ...geometry, positions: [0, 1, 1e100] }, "positions"],
		[{ ...geometry, indices: [0, 1, 3] }, "indices"],
	] as const ) {
		expect( () => ReadCompiledLevelGeometry( Encode( record ), 1024 ) )
			.toThrow( message );
	}
	const truncated = new Uint8Array( [0xdd, 0xff, 0xff, 0xff, 0xff] );
	expect( () => ReadCompiledLevelGeometry( truncated, 1024 ) )
		.toThrow( "remaining bytes" );
} );

it( "expands triangle indices in order without changing the authored basis", () => {
	const bytes = Encode( {
		...geometry, positions: [0, 1, 2, 3, 4, 5, 6, 7, 8],
		indices: [2, 0, 1],
	} );
	const mesh = CreateCompiledLevelMeshRenderer(
		ReadCompiledLevelGeometry( bytes, bytes.length ),
	);
	expect( mesh.coordinateVersion ).toBe( 2 );
	expect( mesh ).toHaveProperty(
		"props.Mesh.vertices", [6, 7, 8, 0, 1, 2, 3, 4, 5],
	);
} );
