/** @vitest-environment node */
import { expect, it } from "vitest";
import { ReadProbeBakeSettings } from "../Source/ReadProbeBakeSettings.ts";

it( "keeps authored quality and capture settings and rejects invalid maps and grids", () => {
	const source = {
		version: 1, map: "Content/maps/hall.cselevelbin", quality: "Preview",
		size: [2, 1, 3], origin: [-4, 0, 0], spacing: [2, 4, 6],
		band: 1, captureSize: 8, near: 0.1, far: 12, signedRange: 4,
	};
	const read = ( overwrite: object = {} ) => ReadProbeBakeSettings( JSON.stringify( { ...source, ...overwrite } ) );
	expect( read() ).toEqual( {
		map: source.map, quality: "Preview", grid: {
			size: source.size, origin: source.origin, spacing: source.spacing, band: 1,
		}, capture: { size: 8, near: 0.1, far: 12 }, signedRange: 4,
	} );
	expect( () => read( { map: "Content/../hall.cselevelbin" } ) ).toThrow( TypeError );
	expect( () => read( { spacing: [0, 1, 2] } ) ).toThrow( TypeError );
	expect( () => read( { far: 0.1 } ) ).toThrow( TypeError );
	expect( () => read( { captureSize: null } ) ).toThrow( TypeError );
	expect( () => read( { quality: "constructor" } ) ).toThrow( TypeError );
	for ( const [quality, size] of [["Preview", 8], ["Test", 16], ["Production", 32]] ) {
		expect( read( { quality, captureSize: undefined } ).capture.size ).toBe( size );
		expect( read( { quality, captureSize: 12 } ).capture.size ).toBe( 12 );
	}
} );
