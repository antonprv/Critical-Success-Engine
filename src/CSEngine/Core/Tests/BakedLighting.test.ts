import { IsCurrentLighting, ReadBakedLightingManifest } from "@cse/baked-lighting";
import { expect, it } from "vitest";

const hash = "a".repeat( 64 );
const source = {
	version: 1, solver: "raster-1", quality: "Production", coverage: 1,
	complete: true, hashes: {
		geometry: hash, materials: hash, lights: hash, uv: hash, settings: hash,
	},
	textures: [{ path: "hall/probes.ktx2", hash }],
} as const;

it( "rejects stale inputs and mismatched quality", () => {
	const bake = ReadBakedLightingManifest( JSON.stringify( source ) );
	expect( IsCurrentLighting( bake, source ) ).toBe( true );
	expect( IsCurrentLighting( bake, { ...source, quality: "Preview" } ) )
		.toBe( false );
	expect( IsCurrentLighting( bake, {
		...source, hashes: { ...source.hashes, geometry: "b".repeat( 64 ) },
	} ) ).toBe( false );
} );

it( "rejects incomplete publication and paths outside the bake directory", () => {
	const read = ( patch: object ) => ReadBakedLightingManifest(
		JSON.stringify( { ...source, ...patch } ),
	);
	expect( () => read( { coverage: 0.5 } ) ).toThrow( "full coverage" );
	expect( () => read( { textures: [{ path: "../probes.ktx2", hash }] } ) )
		.toThrow( "texture path" );
	expect( IsCurrentLighting( read( { complete: false } ), source ) )
		.toBe( false );
} );
