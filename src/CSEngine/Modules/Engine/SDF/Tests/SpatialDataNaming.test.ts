// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";
import * as Sdf from "../Source/Index";

const Cases = [
	[ "Bake/SdfBakedLayer.ts", "BakedChanges", "ISdfBakedChanges", true ],
	[ "Bake/SdfBakedLayer.ts", "BakeOptions", "FSdfBakeOptions", true ],
	[ "Bricks/SdfVolume.ts", "SdfVolumeOptions", "FSdfVolumeOptions", true ],
	[ "Bricks/SdfVolume.ts", "SdfVolumeStats", "FSdfVolumeStats", true ],
	[
		"Mesh/MeshChunks.ts",
		"MeshChunksOptions",
		"FSdfMeshChunksOptions",
		true,
	],
	[ "Mesh/MeshChunks.ts", "SdfChunk", "FSdfChunk", true ],
	[ "Mesh/MeshChunks.ts", "ChunkJob", "FSdfChunkJob", true ],
	[ "Mesh/MeshChunks.ts", "MeshChunksUpdate", "FSdfMeshChunksUpdate", true ],
	[ "Mesh/SurfaceNets.ts", "ChunkOptions", "FSdfChunkOptions", true ],
	[ "Mesh/SurfaceNets.ts", "SdfMeshData", "FSdfMeshData", true ],
	[ "Spatial/Aabb.ts", "Aabb", "FSdfAabb", true ],
	[ "Spatial/Bvh.ts", "BvhItem", "FSdfBvhItem", true ],
	[ "Mesh/MeshChunks.ts", "AreaChunk", "FSdfAreaChunk", false ],
	[ "Mesh/MeshChunks.ts", "RankedJob", "FSdfRankedJob", false ],
] as const;

it.each( Cases )( "classifies %s: %s -> %s", (
	file, legacy, canonical, isPublic,
) => {
	const path = resolve( import.meta.dirname, "../Source", file );
	const source = ts.createSourceFile(
		path, readFileSync( path, "utf8" ), ts.ScriptTarget.Latest, true,
	);
	const declarations = source.statements.filter(
		node => ts.isInterfaceDeclaration( node )
			|| ts.isTypeAliasDeclaration( node ),
	);
	const declaration = declarations.find( c => c.name.text === canonical );
	const alias = declarations.find( c => c.name.text === legacy );

	expect( declaration ).toBeDefined();
	expect( declaration!.modifiers?.some(
		m => m.kind === ts.SyntaxKind.ExportKeyword,
	) ?? false ).toBe( isPublic );
	if ( isPublic ) {
		expect( alias && ts.isTypeAliasDeclaration( alias )
			&& alias.type.getText( source ) ).toBe( canonical );
		expect( alias?.modifiers?.some(
			m => m.kind === ts.SyntaxKind.ExportKeyword,
		) ).toBe( true );
	} else {
		expect( alias ).toBeUndefined();
	}
	expect( Reflect.has( Sdf, canonical ) ).toBe( false );
	expect( Reflect.has( Sdf, legacy ) ).toBe( false );
} );

it( "keeps box storage and BVH identifiers unchanged", () => {
	const box = Sdf.CreateAabb( -1, -2, -3, 4, 5, 6 );
	const tree = new Sdf.CSSdfBvh();

	expect( box ).toBeInstanceOf( Float64Array );
	expect( box.byteLength ).toBe( 48 );
	expect( Array.from( box ) ).toEqual( [ -1, -2, -3, 4, 5, 6 ] );
	tree.Build( [ { Id: 17, Box: box } ] );
	expect( tree.Query( box ) ).toEqual( [17] );
} );
