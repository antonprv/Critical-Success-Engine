/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { CsScene, GenerateGlsl, GenerateWgsl } from "@cse/render";
import { CreateAabb, FormulaBase, FormulaPresets } from "../Source/Index";
import { CsSdfRaymarchLayer, CsSdfRenderReceiver, FormulaNodes, SdfLighting, SdfNodes } from "../Source/Csr/Index";

/** Every construct of the formula language: params of both kinds, if/else, a return before the end, a component assigned, unary operators, pow over a vec3. */
const Everything = `param float k = 2 in [1, 4];
param vec3 shift = vec3(0.1, 0.2, 0.3);

init {
	c = p + shift;
}

iterate {
	vec3 w;
	float b;
	float a = -z.x + b;

	if (!(a > 0) && a < 10 || a == 3) {
		w = pow(z, 2);
	} else {
		w = abs(z) * k;
	}
	w.y += 0.5;
	w.x -= atan(z.y, z.x);
	w.z *= 2;
	w.z /= max(dr, 1);
	if (a != 1) {
		dr = dr * 2 + 1;
	}
	z = clamp(mod(w, 3) + c, -10, 10);
}

distance {
	if (r > 100) {
		return r;
	}
	float d = length(z) - 1;

	return d * 0.5;
}
`;

/** A layer marching a formula, built as for WebGL2 and WebGPU. */
function Shaders( base: FormulaBase ): { Glsl: string; Wgsl: string; } {
	const scene = new CsScene();
	const nodes = new SdfNodes();

	nodes.SetFormula( base, CreateAabb( -2, -2, -2, 2, 2, 2 ), 0.05 );
	const layer = new CsSdfRaymarchLayer( scene.Scene, nodes, new SdfLighting() );

	layer.Update();
	const shaders = {
		Glsl: GenerateGlsl( layer.Mesh, scene.Scene, scene.Camera ).Fragment,
		Wgsl: GenerateWgsl( layer.Mesh, scene.Scene, scene.Camera ).Fragment,
	};

	layer.Dispose();
	return shaders;
}

describe( "formulas on CSRender (TSL)", () => {
	it( "every preset, every construct of the language: built for both backends", () => {
		for ( const { Options } of FormulaPresets ) {
			expect( Shaders( new FormulaBase( Options ) ).Glsl ).toMatch( /for \(/ );
		}
		const all = Shaders( new FormulaBase( { Source: Everything } ) );

		expect( all.Glsl ).toMatch( /atan/ );
		expect( all.Wgsl ).toMatch( /atan2|atan/ );
	} );

	it( "its values as uniforms: changed without building again; the box and the spacing marched", () => {
		const base = new FormulaBase( { Source: Everything, Params: { k: 3 } } );
		const formula = new FormulaNodes( base );

		expect( formula.Params.array[0] ).toBe( 3 );
		formula.Set( new FormulaBase( { Source: Everything } ) );
		expect( formula.Params.array[0] ).toBe( 2 );
		const nodes = new SdfNodes();

		nodes.SetFormula( base, CreateAabb( -1, -2, -3, 1, 2, 3 ), 0.5 );
		expect( [ nodes.HasVolume, nodes.BoundsSize.value.toArray(), nodes.VolumeSize.value.toArray() ] ).toEqual( [ true, [ 2, 4, 6 ], [ 4, 8, 12 ] ] );
		expect( nodes.Range.value ).toBeCloseTo( Math.hypot( 2, 4, 6 ) );
	} );

	it( "the receiver takes a formula for the scene's world; none without one", () => {
		const scene = new CsScene();
		const receiver = new CsSdfRenderReceiver( scene, { Tier: "March" } );
		const base = new FormulaBase( FormulaPresets[1]!.Options );

		expect( receiver.SetFormula( base, CreateAabb( -1, -1, -1, 1, 1, 1 ), 0.1 ) ).toBe( false );
		receiver.Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: false } } );
		expect( receiver.SetFormula( base, CreateAabb( -1, -1, -1, 1, 1, 1 ), 0.1 ) ).toBe( true );
		expect( receiver.Nodes!.Formula ).not.toBeNull();
		// the sun by the march itself (no maps): built so
		scene.BeforeRender.forEach( ( before ) => before() );
		expect( GenerateGlsl( receiver.March!.Mesh, scene.Scene, scene.Camera ).Fragment ).toMatch( /for \(/ );
		receiver.Dispose();
	} );
} );
