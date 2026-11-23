import { ReadCompiledLevelGeometry } from "@cse/compiled-maps";
import { expect, it } from "vitest";
import { CompileMap } from
	"../../Modules/Editor/MapCompiler/Source/CompileMap";

const face = { id: "wall", vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0] };
const source = { version: 1, levelId: "hall", faces: [face] };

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
		.toThrow( 'face "wall"' );
	expect( () => CompileMap( text( [face, face] ) ) ).toThrow( 'ID "wall"' );
	const controller = new AbortController();
	controller.abort();
	expect( () => CompileMap( text( [face] ), controller.signal ) )
		.toThrow( controller.signal.reason );
} );
