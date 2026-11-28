// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";

import {
	Clamp,
	Clamp01,
	DegToRad,
	Lerp,
	RadToDeg,
} from "../Source/Engine/Math/MathUtils";
import { FQuat, Quat } from "../Source/Engine/Math/Quat";
import { FVec3, KindaSmallNumber, Vec3 } from "../Source/Engine/Math/Vec3";

const expectVec = (
	actual: FVec3,
	expected: [number, number, number],
	digits = 6,
): void => {
	expect( actual.X ).toBeCloseTo( expected[0], digits );
	expect( actual.Y ).toBeCloseTo( expected[1], digits );
	expect( actual.Z ).toBeCloseTo( expected[2], digits );
};

describe( "MathUtils", () => {
	it( "converts between degrees and radians", () => {
		expect( 180 * DegToRad ).toBeCloseTo( Math.PI );
		expect( Math.PI * RadToDeg ).toBeCloseTo( 180 );
	} );

	it( "clamps, lerps", () => {
		expect( Clamp( 5, 0, 3 ) ).toBe( 3 );
		expect( Clamp( -1, 0, 3 ) ).toBe( 0 );
		expect( Clamp( 2, 0, 3 ) ).toBe( 2 );
		expect( Clamp01( 1.5 ) ).toBe( 1 );
		expect( Clamp01( -0.5 ) ).toBe( 0 );
		expect( Clamp01( 0.25 ) ).toBe( 0.25 );
		expect( Lerp( 10, 20, 0.25 ) ).toBe( 12.5 );
	} );
} );

describe( "Vec3", () => {
	it( "preserves version-1 direction constants", () => {
		expectVec( FVec3.Zero(), [0, 0, 0] );
		expectVec( FVec3.One(), [1, 1, 1] );
		expectVec( FVec3.LegacyUp(), [0, 1, 0] );
		expectVec( FVec3.LegacyForward(), [0, 0, -1] );
		expectVec( FVec3.Right(), [1, 0, 0] );
	} );

	it( "converts to and from tuples and clones", () => {
		const v = FVec3.FromTuple( [1, 2, 3] );
		expect( v.ToTuple() ).toEqual( [1, 2, 3] );
		const copy = v.Clone();
		copy.X = 9;
		expect( v.X ).toBe( 1 );
		expect( new FVec3().Set( 4, 5, 6 )
			.ToTuple() ).toEqual( [4, 5, 6] );
		expect( new FVec3().CopyFrom( v )
			.ToTuple() ).toEqual( [1, 2, 3] );
	} );

	it( "does arithmetic without mutating (and in place when asked)", () => {
		const a = new FVec3( 1, 2, 3 ),
			b = new FVec3( 4, 5, 6 );
		expectVec( a.Add( b ), [5, 7, 9] );
		expectVec( b.Sub( a ), [3, 3, 3] );
		expectVec( a.Mul( 2 ), [2, 4, 6] );
		expectVec( a.Negated(), [-1, -2, -3] );
		expect( a.ToTuple() ).toEqual( [1, 2, 3] );

		expect( a.AddInPlace( b ) ).toBe( a );
		expectVec( a, [5, 7, 9] );
		expect( a.MulInPlace( 2 ) ).toBe( a );
		expectVec( a, [10, 14, 18] );
	} );

	it( "dot, cross, lengths, distance", () => {
		expect( new FVec3( 1, 2, 3 ).Dot( new FVec3( 4, -5, 6 ) ) ).toBe( 12 );
		expectVec( FVec3.Right().Cross( FVec3.LegacyUp() ), [0, 0, 1] );
		expect( new FVec3( 3, 4, 0 ).Length() ).toBe( 5 );
		expect( new FVec3( 3, 4, 0 ).LengthSq() ).toBe( 25 );
		expect( new FVec3( 1, 1, 1 ).DistanceTo( new FVec3( 1, 1, 4 ) ) )
			.toBe( 3 );
	} );

	it( "normalises, and maps the zero vector to zero", () => {
		expectVec( new FVec3( 0, 3, 4 ).Normalized(), [0, 0.6, 0.8] );
		expectVec( new FVec3().Normalized(), [0, 0, 0] );

		const v = new FVec3( 0, 0, 2 );
		expect( v.NormalizeInPlace() ).toBe( v );
		expectVec( v, [0, 0, 1] );
		expectVec( new FVec3().NormalizeInPlace(), [0, 0, 0] );
	} );

	it( "lerps and detects 'nearly zero'", () => {
		expectVec(
			new FVec3( 0, 0, 0 ).Lerp( new FVec3( 10, 20, 30 ), 0.5 ),
			[5, 10, 15],
		);
		expect( new FVec3( 0, 0, 0 ).IsNearlyZero() ).toBe( true );
		expect( new FVec3( KindaSmallNumber / 2, 0, 0 ).IsNearlyZero() )
			.toBe( true );
		expect( new FVec3( 0, KindaSmallNumber * 2, 0 ).IsNearlyZero() )
			.toBe( false );
		expect( new FVec3( 0, 0, 0.5 ).IsNearlyZero( 1 ) ).toBe( true );
		expect( new FVec3( 0.1, 0, 0 ).IsNearlyZero( 0.01 ) ).toBe( false );
	} );

	it( "prints compactly", () => {
		expect( new FVec3( 1, 2.345, -3 ).ToString() )
			.toBe( "(1.00, 2.35, -3.00)" );
	} );
} );

describe( "Quat", () => {
	const forward = FVec3.LegacyForward();

	it(
		"in place, nothing made: an axis turn, yaw then pitch, a turn added "
			+ "before, a vector turned into another, slerp between kept "
			+ "numbers",
		() => {
			const yaw = FQuat.FromAxisAngle( new FVec3( 0, 1, 0 ), 0.7 );
			const pitch = FQuat.FromAxisAngle( new FVec3( 1, 0, 0 ), -0.3 );
			const both = new FQuat().SetLegacyYawPitch( 0.7, -0.3 );
			const expected = yaw.Mul( pitch );

			for ( const k of [ "X", "Y", "Z", "W" ] as const ) {
				expect( both[k] ).toBeCloseTo( expected[k], 6 );
				expect( FQuat.FromLegacyYawPitch( 0.7, -0.3 )[k] )
					.toBeCloseTo( expected[k], 6 );
			}
			// a zero axis: no turn about anything
			expect( FQuat.FromAxisAngle( new FVec3(), 1 ).X ).toBe( 0 );
			const spun = new FQuat().CopyFrom( pitch )
				.Premultiply( yaw );

			for ( const k of [ "X", "Y", "Z", "W" ] as const ) {
				expect( spun[k] ).toBeCloseTo( expected[k], 6 );
			}
			const out = new FVec3();

			expect( both.RotateInto( 0, 0, -1, out ) ).toBe( out );
			expect( out.X ).toBeCloseTo( both.Rotate( forward ).X, 9 );
			const poses = Float64Array.of( 0, 0, 0, 1, ...yaw.ToTuple() );
			const into = new Float64Array( 4 );

			FQuat.SlerpInto( poses, 0, 4, 0.5, into, 0 );
			const half = FQuat.Slerp( FQuat.Identity(), yaw, 0.5 );

			expect( into[1] ).toBeCloseTo( half.Y, 6 );
			// the long way round taken short; nearly the same: the lerp
			const negated = Float64Array.of( 0, 0, 0, 1, 0, -yaw.Y, 0, -yaw.W );

			FQuat.SlerpInto( negated, 0, 4, 0.5, into, 0 );
			expect( into[1] ).toBeCloseTo( half.Y, 6 );
			const close = Float64Array.of( 0, 0, 0, 1, 0, 0.001, 0, 1 );

			FQuat.SlerpInto( close, 0, 4, 0.5, into, 0 );
			expect( into[3] ).toBeCloseTo( 1, 5 );
			// the normalised lerp: the same at a physics step's angle, the
			// short way round, of unit length
			const step = FQuat.FromAxisAngle( new FVec3( 0, 1, 0 ), 0.3 );
			const steps = Float64Array.of( 0, 0, 0, 1, ...step.ToTuple() );
			const slerped = new Float64Array( 4 );

			FQuat.SlerpInto( steps, 0, 4, 0.37, slerped, 0 );
			FQuat.NlerpInto( steps, 0, 4, 0.37, into, 0 );
			for ( let k = 0; k < 4; k++ ) {
				expect( into[k] ).toBeCloseTo( slerped[k]!, 3 );
			}
			FQuat.NlerpInto( negated, 0, 4, 0.5, into, 0 );
			expect( into[1] ).toBeCloseTo( half.Y, 6 );
			expect( Math.hypot( ...into ) ).toBeCloseTo( 1, 12 );
		},
	);

	it( "identity and tuples", () => {
		expect( FQuat.Identity().ToTuple() ).toEqual( [0, 0, 0, 1] );
		expect( FQuat.FromTuple( [1, 2, 3, 4] ).ToTuple() )
			.toEqual( [1, 2, 3, 4] );
		const q = new FQuat().Set( 1, 2, 3, 4 );
		expect( q.ToTuple() ).toEqual( [1, 2, 3, 4] );
		expect( new FQuat().CopyFrom( q )
			.ToTuple() ).toEqual( [1, 2, 3, 4] );
		const clone = q.Clone();
		clone.X = 99;
		expect( q.X ).toBe( 1 );
	} );

	it(
		"rotates about an axis; +90 degrees about Y turns forward (-Z) to the "
			+ "left (-X)",
		() => {
			expectVec(
				FQuat.FromAxisAngle( FVec3.LegacyUp(), Math.PI / 2 ).Rotate( forward ),
				[-1, 0, 0],
			);
			// axis is normalised
			expectVec(
				FQuat.FromAxisAngle( new FVec3( 0, 5, 0 ), Math.PI )
					.Rotate( FVec3.Right() ),
				[-1, 0, 0],
			);
		},
	);

	it( "builds yaw/pitch like an FPS camera: positive pitch looks up", () => {
		expectVec(
			FQuat.FromLegacyYawPitch( 0, Math.PI / 2 ).Rotate( forward ),
			[0, 1, 0],
		);
		expectVec(
			FQuat.FromLegacyYawPitch( Math.PI / 2, 0 ).Rotate( forward ),
			[-1, 0, 0],
		);
	} );

	it( "multiplies (the right operand is applied first) and inverts", () => {
		const yaw = FQuat.FromAxisAngle( FVec3.LegacyUp(), Math.PI / 2 );
		const pitch = FQuat.FromAxisAngle( FVec3.Right(), Math.PI / 2 );
		expectVec(
			yaw.Mul( pitch ).Rotate( forward ),
			[0, 1, 0].map( ( v, i ) => ( i === 1 ? 1 : v ) ) as [
				number,
				number,
				number,
			],
		);

		expectVec(
			yaw.Inverse().Rotate( yaw.Rotate( FVec3.One() ) ),
			[1, 1, 1],
		);
		expect( new FQuat( 0, 0, 0, 0 ).Inverse()
			.ToTuple() ).toEqual( [0, 0, 0, 1] ); // degenerate -> identity
	} );

	it( "normalises, and maps a zero quaternion to identity", () => {
		const q = new FQuat( 0, 0, 0, 2 ).Normalized();
		expect( q.ToTuple() ).toEqual( [0, 0, 0, 1] );
		expect( new FQuat( 0, 0, 0, 0 ).Normalized()
			.ToTuple() ).toEqual( [0, 0, 0, 1] );
	} );

	it(
		"looks at every direction: forward ends up pointing at the target",
		() => {
			const directions: [number, number, number][] = [
				[0, 0, -1], [0, 0, 1], [1, 0, 0], [-1, 0, 0], [0, 1, 0.01],
				[0, -1, 0.01],
				[1, 1, 1], [-1, 1, -1], [1, -1, 1], [-3, -2, 5], [2, 5, -1],
				[0.2, -4, -0.1],
			];

			for ( const d of directions ) {
				const target = new FVec3( ...d );
				const q = FQuat.LegacyLookAt(
					new FVec3( 1, 2, 3 ),
					new FVec3( 1, 2, 3 ).Add( target ),
				);
				const dir = q.Rotate( forward );
				const unit = target.Normalized();
				expectVec( dir, [unit.X, unit.Y, unit.Z], 4 );
			}
		},
	);

	it( "handles degenerate look-at requests", () => {
		// same point
		expect( FQuat.LegacyLookAt( FVec3.One(), FVec3.One() ).ToTuple() )
			.toEqual( [0, 0, 0, 1] );
		// parallel to the up hint
		const straightUp = FQuat.LegacyLookAt( FVec3.Zero(), new FVec3( 0, 5, 0 ) );
		expectVec( straightUp.Rotate( forward ), [0, 1, 0], 4 );
		// custom up hint
		const custom = FQuat.LegacyLookAt(
			FVec3.Zero(),
			new FVec3( 0, 0, -5 ),
			new FVec3( 1, 0, 0 ),
		);
		expectVec( custom.Rotate( forward ), [0, 0, -1], 4 );
	} );

	it( "slerps along the short way", () => {
		const a = FQuat.Identity();
		const b = FQuat.FromAxisAngle( FVec3.LegacyUp(), Math.PI / 2 );

		expectVec(
			FQuat.Slerp( a, b, 0.5 ).Rotate( forward ),
			[-Math.SQRT1_2, 0, -Math.SQRT1_2],
			5,
		);
		expectVec( FQuat.Slerp( a, b, 0 ).Rotate( forward ), [0, 0, -1] );
		expectVec( FQuat.Slerp( a, b, 1 ).Rotate( forward ), [-1, 0, 0] );

		// -b is the same rotation as b: slerp must flip it instead of going the
		// long way round.
		const negated = new FQuat( -b.X, -b.Y, -b.Z, -b.W );
		expectVec(
			FQuat.Slerp( a, negated, 0.5 ).Rotate( forward ),
			[-Math.SQRT1_2, 0, -Math.SQRT1_2],
			5,
		);

		// Nearly identical orientations take the lerp path (no division by
		// sin(~0)).
		const almost = FQuat.FromAxisAngle( FVec3.LegacyUp(), 0.001 );
		const mid = FQuat.Slerp( a, almost, 0.5 );
		expect( mid.W ).toBeCloseTo( 1, 6 );
		expect( Number.isFinite( mid.Y ) ).toBe( true );
	} );
} );

it( "preserves the legacy math constructors", () => {
	expect( Vec3 ).toBe( FVec3 );
	expect( Quat ).toBe( FQuat );
} );
