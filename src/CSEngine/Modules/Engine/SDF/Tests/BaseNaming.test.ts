// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import * as Sdf from "../Source/Index";
import * as Layers from "../Source/Field/BaseLayers";
import * as Fractal from "../Source/Field/Fractal";
import * as Formula from "../Source/Field/Formula/FormulaBase";

const Cases = [
	{
		api: Layers, legacy: "GroundPlane", canonical: "CSSdfGroundPlane",
		descriptor: { Kind: "Ground", Height: 2, MaterialId: 3 },
		create: () => new Layers.GroundPlane( 2, 3 ),
	},
	{
		api: Layers, legacy: "NoiseTerrain", canonical: "CSSdfNoiseTerrain",
		descriptor: { Kind: "Noise", Options: { Seed: 17, MaterialId: 4 } },
		create: () => new Layers.NoiseTerrain( { Seed: 17, MaterialId: 4 } ),
	},
	{
		api: Fractal, legacy: "MandelbulbBase",
		canonical: "CSSdfMandelbulbBase",
		descriptor: {
			Kind: "Mandelbulb",
			Options: { Power: 2, Iterations: 5 },
		},
		create: () => new Fractal.MandelbulbBase( { Power: 2, Iterations: 5 } ),
	},
	{
		api: Formula, legacy: "FormulaBase", canonical: "CSSdfFormulaBase",
		descriptor: {
			Kind: "Formula",
			Options: Sdf.InvertedMandelbrotFormula( 20 ),
		},
		create: () => new Formula.FormulaBase(
			Sdf.InvertedMandelbrotFormula( 20 ),
		),
	},
] as const satisfies readonly {
	api: object; legacy: string; canonical: string;
	descriptor: Sdf.SdfBaseDescriptor; create: () => Sdf.SdfBaseLayer;
}[];

it.each( Cases )(
	"preserves $legacy direct and barrel constructor identity",
	( { api, legacy, canonical } ) => {
		const previous = Reflect.get( api, legacy );
		expect( previous.name ).toBe( canonical );
		expect( Reflect.get( api, canonical ) ).toBe( previous );
		expect( Reflect.get( Sdf, legacy ) ).toBe( previous );
		expect( Reflect.get( Sdf, canonical ) ).toBe( previous );
	},
);

it.each( Cases )(
	"restores $legacy from the original descriptor",
	( { descriptor, create, canonical } ) => {
		const source = JSON.stringify( descriptor );
		const parsed = JSON.parse( source ) as Sdf.SdfBaseDescriptor;
		const layer = Sdf.CreateBaseLayer( parsed );
		const legacy: Sdf.SdfBaseLayer = create();

		expect( layer.constructor.name ).toBe( canonical );
		expect( layer.constructor ).toBe( legacy.constructor );
		for ( const [ x, y, z ] of [
			[ 0.2, 0.7, 1.1 ], [ -3, 4, 2 ], [ 10, 2, -5 ],
		] as const ) {
			expect( layer.Distance( x, y, z ) )
				.toBe( legacy.Distance( x, y, z ) );
			expect( layer.MaterialId ).toBe( legacy.MaterialId );
			expect( layer.MaterialB ).toBe( legacy.MaterialB );
			expect( layer.MaterialMix ).toBe( legacy.MaterialMix );
		}
		expect( JSON.stringify( parsed ) ).toBe( source );
	},
);
