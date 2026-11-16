import { describe, expect, it } from "vitest";
import { Quat } from "../Source/Engine/Math/Quat";
import { Vec3 } from "../Source/Engine/Math/Vec3";
import {
	LegacyToBlenderRotation,
	LegacyToBlenderVector,
} from "../Source/Engine/Math/WorldBasis";

function Close( actual: Vec3, expected: Vec3 ): void {
	for ( const key of ["X", "Y", "Z"] as const ) {
		expect( actual[key] ).toBeCloseTo( expected[key], 6 );
	}
}

describe( "Blender public math", () => {
	it( "defines a right-handed X-right, Y-forward, Z-up frame", () => {
		expect( Vec3.Right().ToTuple() ).toEqual( [1, 0, 0] );
		expect( Vec3.Forward().ToTuple() ).toEqual( [0, 1, 0] );
		expect( Vec3.Up().ToTuple() ).toEqual( [0, 0, 1] );
		Close( Vec3.Right().Cross( Vec3.Forward() ), Vec3.Up() );
		Close( Vec3.Forward().Cross( Vec3.Up() ), Vec3.Right() );
	} );

	it( "turns left about Z and pitches up about X", () => {
		Close(
			Quat.FromYawPitch( Math.PI / 2, 0 ).Rotate( Vec3.Forward() ),
			new Vec3( -1, 0, 0 ),
		);
		Close(
			Quat.FromYawPitch( 0, Math.PI / 2 ).Rotate( Vec3.Forward() ),
			Vec3.Up(),
		);
		Close(
			Quat.FromYawPitch( 0, 0 ).Rotate( Vec3.Forward() ),
			Vec3.Forward(),
		);
		const expected = Quat.FromAxisAngle( Vec3.Up(), 0.7 ).Mul(
			Quat.FromAxisAngle( Vec3.Right(), -0.3 ),
		);

		for ( const actual of [
			Quat.FromYawPitch( 0.7, -0.3 ),
			new Quat().SetYawPitch( 0.7, -0.3 ),
		] ) {
			Close(
				actual.Rotate( Vec3.Forward() ),
				expected.Rotate( Vec3.Forward() ),
			);
			Close( actual.Rotate( Vec3.Up() ), expected.Rotate( Vec3.Up() ) );
		}
	} );

	it(
		"aims +Y at targets along all six signed axes and an oblique direction",
		() => {
			const origin = new Vec3( 3, -4, 5 );

			for ( const direction of [
				Vec3.Right(),
				Vec3.Forward(),
				Vec3.Up(),
				new Vec3( 2, -3, 4 ),
			] ) {
				for ( const sign of [1, -1] ) {
					const target = direction.Mul( sign ).Normalized();
					const rotation = Quat.LookAt(
						origin,
						origin.Add( target ),
					);
					Close( rotation.Rotate( Vec3.Forward() ), target );
					expect( Math.hypot( ...rotation.ToTuple() ) )
						.toBeCloseTo( 1, 6 );
					Close(
						rotation.Rotate( Vec3.Right() ).Cross( target ),
						rotation.Rotate( Vec3.Up() ),
					);
				}
			}
		},
	);

	it(
		"keeps upright identity, custom roll and coincident-target behavior",
		() => {
			Close(
				Quat.LookAt( Vec3.Zero(), Vec3.Forward() ).Rotate( Vec3.Up() ),
				Vec3.Up(),
			);
			Close(
				Quat.LookAt( Vec3.Zero(), Vec3.Forward(), Vec3.Right() )
					.Rotate( Vec3.Up() ),
				Vec3.Right(),
			);
			Close(
				Quat.LookAt( Vec3.One(), Vec3.One() ).Rotate( Vec3.Forward() ),
				Vec3.Forward(),
			);
		},
	);

	it(
		"matches the rotated version-1 frame for combined yaw and pitch",
		() => {
			for ( const [yaw, pitch] of [
				[0.7, -0.3],
				[-1.2, 0.5],
				[Math.PI, 0],
			] ) {
				const legacy = Quat.FromLegacyYawPitch( yaw!, pitch! );
				const native = Quat.FromYawPitch( yaw!, pitch! );
				const converted = Quat.FromTuple(
					LegacyToBlenderRotation( legacy.ToTuple() ),
				);
				Close(
					native.Rotate( Vec3.Forward() ),
					converted.Rotate( Vec3.Forward() ),
				);
				Close( native.Rotate( Vec3.Forward() ), Vec3.FromTuple(
					LegacyToBlenderVector(
						legacy.Rotate( Vec3.LegacyForward() ).ToTuple(),
					),
				) );
			}
		},
	);
} );
