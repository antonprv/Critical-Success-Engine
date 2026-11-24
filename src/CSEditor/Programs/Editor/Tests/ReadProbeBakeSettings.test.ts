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
	expect( () => read( { extent: [2, 4, 6] } ) ).toThrow( /cannot be combined/ );
	for ( const [quality, count] of [["Preview", 2], ["Test", 3], ["Production", 4]] as const ) {
		const grid = read( { quality, size: undefined, spacing: undefined, extent: [2, 4, 6] } ).grid;
		expect( grid.size ).toEqual( [count, count, count] );
		expect( grid.spacing.map( n => n * (count - 1) ) ).toEqual( [2, 4, 6] );
	}
	for ( const [quality, size] of [["Preview", 8], ["Test", 16], ["Production", 32]] ) {
		expect( read( { quality, captureSize: undefined } ).capture.size ).toBe( size );
		expect( read( { quality, captureSize: 12 } ).capture.size ).toBe( 12 );
	}
} );

it( "preserves authored lighting and rejects invalid directional and material inputs", () => {
	const lighting = {
		towardLight: [-2, 0, 3], irradiance: [0, 2, 3], fallback: [0, 0.25, 1],
		materials: Object.fromEntries( [
			["a-floor", [1, 0, 0]], ["z-wall", [0, 1, 0]], ["__proto__", [0, 0, 1]],
		] ),
	};
	const read = ( value: unknown ) => ReadProbeBakeSettings( JSON.stringify( {
		version: 1, map: "Content/maps/hall.cselevelbin", quality: "Test",
		extent: [2, 4, 6], origin: [0, 0, 0], band: 2, near: 0.1, far: 12, signedRange: 4,
		lighting: value,
	} ) ).lighting;
	const parsed = read( lighting )!;
	expect( parsed ).toEqual( lighting );
	expect( Object.keys( parsed.materials ) ).toEqual( ["__proto__", "a-floor", "z-wall"] );
	expect( () => read( null ) ).toThrow( "Invalid probe bake lighting" );
	expect( () => read( { ...lighting, towardLight: [0, 0, 0] } ) ).toThrow( "Invalid directional bake light" );
	expect( () => read( { ...lighting, materials: [] } ) ).toThrow( "Invalid probe bake materials" );
	expect( () => read( { ...lighting, irradiance: [0, -1, 1] } ) ).toThrow( "Invalid probe bake vector" );
	expect( () => read( { ...lighting, materials: { wall: [0, 0, 2] } } ) ).toThrow( "Invalid probe bake vector" );
} );
