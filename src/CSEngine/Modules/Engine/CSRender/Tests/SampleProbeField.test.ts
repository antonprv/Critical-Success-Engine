import { Vector3 } from "three/webgpu";
import { expect, it } from "vitest";
import { SampleProbeField } from "../Source/SampleProbeField.ts";

it( "validates the field and samples an L2 coefficients grid", () => {
	const coefficients = new Float64Array( 27 );
	coefficients[0] = 1;
	const field = { size: [1, 1, 1], band: 2, probes: [coefficients] } as const;
	const origin = new Vector3(),
		normal = new Vector3(
			1,
			0,
			0,
		),
		target = new Vector3();
	expect( SampleProbeField( field, origin, normal, target ).x )
		.toBeCloseTo( 0.886227 );
	expect(
		() => SampleProbeField(
			{ ...field, probes: [] },
			origin,
			normal,
			target,
		),
	)
		.toThrow( "Invalid probe field dimensions" );
	expect(
		() => SampleProbeField( { ...field, band: 1 }, origin, normal, target ),
	)
		.toThrow( "Probe band does not match" );
} );

it( "blends eight grid corners and renormalizes around invalid probes", () => {
	const probes = Array.from( { length: 8 }, ( _, index ) => {
		const coefficients = new Float64Array( 12 );
		coefficients[0] = index;
		return coefficients;
	} );
	const field = { size: [2, 2, 2], band: 1, probes } as const;
	const normal = new Vector3( 0, 0, 1 );
	const target = new Vector3();
	const middle = new Vector3( 0.5, 0.5, 0.5 );
	expect( SampleProbeField( field, middle, normal, target ).x )
		.toBeCloseTo( 3.5 * 0.886227 );
	const sparse = { ...field, probes: [undefined, ...probes.slice( 1 )] };
	expect( SampleProbeField( sparse, middle, normal, target ).x )
		.toBeCloseTo( 4 * 0.886227 );
	expect(
		SampleProbeField( field, new Vector3( 1, 0, 1 ), normal, target ).x,
	)
		.toBeCloseTo( 5 * 0.886227 );
	expect( SampleProbeField( sparse, new Vector3(), normal, target ).length() )
		.toBe( 0 );
	expect(
		SampleProbeField( field, new Vector3( -0.1, 0, 0 ), normal, target )
			.length(),
	).toBe( 0 );
} );
