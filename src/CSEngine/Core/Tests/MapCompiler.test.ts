import { ReadCompiledLevelGeometry } from "@cse/compiled-maps";
import { CreateCompiledLevelMeshRenderer } from "@cse/compiled-maps";
import { expect, it } from "vitest";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CompileMap } from
	"../../Modules/Editor/MapCompiler/Source/CompileMap";
import { CompileMapFile } from
	"../../Modules/Editor/MapCompiler/Source/CompileMapFile";

const face = { id: "wall", vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0] };
const source = { version: 1, levelId: "hall", faces: [face] };

it( "preserves authored lightmap UVs through polygon triangulation", () => {
	const quad = {
		id: "floor", vertices: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
		lightmapUvs: [0, 0, 1, 0, 1, 1, 0, 1],
	};
	const compile = ( faces: unknown[] ) => CompileMap(
		JSON.stringify( { ...source, faces } ),
	);
	const bytes = compile( [quad] );
	const geometry = ReadCompiledLevelGeometry( bytes, bytes.length );
	expect( CreateCompiledLevelMeshRenderer( geometry ).props.Mesh )
		.toHaveProperty( "lightmapUvs", [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1] );
	expect( () => compile( [quad, face] ) ).toThrow( "face \"wall\"" );
	expect( () => compile( [{ ...quad, lightmapUvs: [0, 1] }] ) )
		.toThrow( "face \"floor\"" );
} );

it( "selects connected and unassigned faces for a known view sector", () => {
	const vertices = ( offset: number ) => face.vertices.map( n => n + offset );
	const bytes = CompileMap( JSON.stringify( {
		...source, sectors: ["entry", "hall", "sealed"], portals: [["entry", "hall"]],
		sectorBounds: {
			entry: { min: [0, 0, 0], max: [2, 2, 2] },
			sealed: { min: [2, 0, 0], max: [4, 2, 2] },
		},
		faces: [
			{ id: "connected", sector: "hall", vertices: vertices( 0 ) },
			{ id: "isolated", sector: "sealed", vertices: vertices( 2 ) },
			{ id: "shared", vertices: vertices( 4 ) },
		],
	} ) );
	const map = ReadCompiledLevelGeometry( bytes, bytes.length );
	expect( CreateCompiledLevelMeshRenderer( map, undefined, [1, 1, 1] ) )
		.toHaveProperty( "props.Mesh.vertices", [...vertices( 0 ), ...vertices( 4 )] );
	expect( CreateCompiledLevelMeshRenderer( map, undefined, [2, 1, 1] ) )
		.toHaveProperty( "props.Mesh.vertices", [
			...vertices( 0 ), ...vertices( 2 ), ...vertices( 4 ),
		] );
	expect( CreateCompiledLevelMeshRenderer( map, undefined, "entry" ) )
		.toHaveProperty( "props.Mesh.vertices", [...vertices( 0 ), ...vertices( 4 )] );
	expect( CreateCompiledLevelMeshRenderer( map, undefined, "unknown" ) )
		.toHaveProperty( "props.Mesh.vertices", [
			...vertices( 0 ), ...vertices( 2 ), ...vertices( 4 ),
		] );
} );

it( "compiles connected portal sectors and retains isolated sectors", () => {
	const sectors = ["hall", "entry", "exit", "sealed"];
	const portals = [["entry", "hall"], ["hall", "exit"]];
	const compile = ( values: string[], links: string[][] ) => CompileMap(
		JSON.stringify( { ...source, sectors: values, portals: links } ),
	);
	const bytes = compile( sectors, portals );
	expect( compile( [...sectors].reverse(), [...portals].reverse() ) )
		.toEqual( bytes );
	const { Visibility } = ReadCompiledLevelGeometry( bytes, bytes.length );
	expect( Visibility?.get( "entry" ) ).toEqual( ["entry", "exit", "hall"] );
	expect( Visibility?.get( "sealed" ) ).toEqual( ["sealed"] );
	expect( () => compile( sectors, [["hall", "unknown"]] ) )
		.toThrow( "known sectors" );
} );

it( "triangulates convex faces in either authored winding", () => {
	for ( const winding of [1, -1] ) {
		const vertices = [0, 0, 0, 1, 0, 0, 1, winding, 0, 0, winding, 0];
		const bytes = CompileMap( JSON.stringify( {
			...source, faces: [{ id: "floor", vertices }],
		} ) );
		const geometry = ReadCompiledLevelGeometry( bytes, bytes.length );
		expect( [...geometry.Positions] ).toEqual( vertices );
		expect( [...geometry.Indices] ).toEqual( [0, 1, 2, 0, 2, 3] );
	}
} );

it( "rejects crossed, concave and nonplanar polygons by face ID", () => {
	for ( const vertices of [
		[0, 0, 0, 1, 1, 0, 1, 0, 0, 0, 1, 0],
		[0, 0, 0, 2, 0, 0, 0.5, 0.5, 0, 0, 2, 0],
		[0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 1],
	] ) {
		const text = JSON.stringify( { ...source, faces: [{ id: "bad", vertices }] } );
		expect( () => CompileMap( text ) ).toThrow( "Map face \"bad\"" );
	}
} );

it( "publishes a level file and preserves it after a failed rebuild", async () => {
	const directory = await mkdtemp( join( tmpdir(), "cse-map-compile-" ) );
	const input = join( directory, "source map.csemap" );
	const output = join( directory, "compiled level.cselevelbin" );

	try {
		await writeFile( input, JSON.stringify( source ) );
		await CompileMapFile( input, output );
		const published = await readFile( output );
		expect( ReadCompiledLevelGeometry( published, 1024 ).LevelId )
			.toBe( "hall" );

		await writeFile( input, "{ invalid" );
		await expect( CompileMapFile( input, output ) ).rejects
			.toBeInstanceOf( SyntaxError );
		expect( await readFile( output ) ).toEqual( published );
		expect( ( await readdir( directory ) ).sort() )
			.toEqual( ["compiled level.cselevelbin", "source map.csemap"] );
	} finally {
		await rm( directory, { recursive: true, force: true } );
	}
} );

it( "compiles a source map deterministically for the existing level reader", () => {
	const text = JSON.stringify( source );
	const output = CompileMap( text );
	expect( CompileMap( text ) ).toEqual( output );
	const geometry = ReadCompiledLevelGeometry( output, output.length );
	expect( geometry.LevelId ).toBe( "hall" );
	expect( [...geometry.Positions] ).toEqual( face.vertices );
	expect( [...geometry.Indices] ).toEqual( [0, 1, 2] );
} );

it( "names malformed and duplicate faces and rejects cancelled work", () => {
	const text = ( faces: unknown[] ) => JSON.stringify( { ...source, faces } );
	expect( () => CompileMap( text( [{ ...face, vertices: [] }] ) ) )
		.toThrow( "face \"wall\"" );
	expect( () => CompileMap( text( [face, face] ) ) ).toThrow( "ID \"wall\"" );
	const controller = new AbortController();
	controller.abort();
	expect( () => CompileMap( text( [face] ), controller.signal ) )
		.toThrow( controller.signal.reason );
} );


it( "preserves material references for each emitted triangle and reads legacy maps", () => {
	const quad = {
		id: "floor", vertices: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
		material: "materials/stone",
	};
	const read = ( faces: unknown[] ) => {
		const bytes = CompileMap( JSON.stringify( { ...source, faces } ) );

		return ReadCompiledLevelGeometry( bytes, bytes.length );
	};
	expect( read( [quad, face] ).TriangleMaterials )
		.toEqual( ["materials/stone", "materials/stone", null] );
	expect( read( [face] ).TriangleMaterials ).toBeUndefined();
	expect( () => read( [{ ...quad, material: "" }] ) ).toThrow( "Invalid material reference" );
} );
