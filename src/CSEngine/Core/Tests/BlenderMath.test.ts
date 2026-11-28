import { describe, expect, it } from "vitest";
import { FQuat } from "../Source/Engine/Math/Quat";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import {
	LegacyToBlenderRotation,
	LegacyToBlenderVector,
} from "../Source/Engine/Math/WorldBasis";

function Close( actual: FVec3, expected: FVec3 ): void {
	for ( const key of ["X", "Y", "Z"] as const ) {
		expect( actual[key] ).toBeCloseTo( expected[key], 6 );
	}
}

describe( "Blender public math", () => {
	it( "defines a right-handed X-right, Y-forward, Z-up frame", () => {
		expect( FVec3.Right().ToTuple() ).toEqual( [1, 0, 0] );
		expect( FVec3.Forward().ToTuple() ).toEqual( [0, 1, 0] );
		expect( FVec3.Up().ToTuple() ).toEqual( [0, 0, 1] );
		Close( FVec3.Right().Cross( FVec3.Forward() ), FVec3.Up() );
		Close( FVec3.Forward().Cross( FVec3.Up() ), FVec3.Right() );
	} );

	it( "turns left about Z and pitches up about X", () => {
		Close(
			FQuat.FromYawPitch( Math.PI / 2, 0 ).Rotate( FVec3.Forward() ),
			new FVec3( -1, 0, 0 ),
		);
		Close(
			FQuat.FromYawPitch( 0, Math.PI / 2 ).Rotate( FVec3.Forward() ),
			FVec3.Up(),
		);
		Close(
			FQuat.FromYawPitch( 0, 0 ).Rotate( FVec3.Forward() ),
			FVec3.Forward(),
		);
		const expected = FQuat.FromAxisAngle( FVec3.Up(), 0.7 ).Mul(
			FQuat.FromAxisAngle( FVec3.Right(), -0.3 ),
		);

		for ( const actual of [
			FQuat.FromYawPitch( 0.7, -0.3 ),
			new FQuat().SetYawPitch( 0.7, -0.3 ),
		] ) {
			Close(
				actual.Rotate( FVec3.Forward() ),
				expected.Rotate( FVec3.Forward() ),
			);
			Close( actual.Rotate( FVec3.Up() ), expected.Rotate( FVec3.Up() ) );
		}
	} );

	it(
		"aims +Y at targets along all six signed axes and an oblique direction",
		() => {
			const origin = new FVec3( 3, -4, 5 );

			for ( const direction of [
				FVec3.Right(),
				FVec3.Forward(),
				FVec3.Up(),
				new FVec3( 2, -3, 4 ),
			] ) {
				for ( const sign of [1, -1] ) {
					const target = direction.Mul( sign ).Normalized();
					const rotation = FQuat.LookAt(
						origin,
						origin.Add( target ),
					);
					Close( rotation.Rotate( FVec3.Forward() ), target );
					expect( Math.hypot( ...rotation.ToTuple() ) )
						.toBeCloseTo( 1, 6 );
					Close(
						rotation.Rotate( FVec3.Right() ).Cross( target ),
						rotation.Rotate( FVec3.Up() ),
					);
				}
			}
		},
	);

	it(
		"keeps upright identity, custom roll and coincident-target behavior",
		() => {
			Close(
				FQuat.LookAt( FVec3.Zero(), FVec3.Forward() ).Rotate( FVec3.Up() ),
				FVec3.Up(),
			);
			Close(
				FQuat.LookAt( FVec3.Zero(), FVec3.Forward(), FVec3.Right() )
					.Rotate( FVec3.Up() ),
				FVec3.Right(),
			);
			Close(
				FQuat.LookAt( FVec3.One(), FVec3.One() ).Rotate( FVec3.Forward() ),
				FVec3.Forward(),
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
				const legacy = FQuat.FromLegacyYawPitch( yaw!, pitch! );
				const native = FQuat.FromYawPitch( yaw!, pitch! );
				const converted = FQuat.FromTuple(
					LegacyToBlenderRotation( legacy.ToTuple() ),
				);
				Close(
					native.Rotate( FVec3.Forward() ),
					converted.Rotate( FVec3.Forward() ),
				);
				Close( native.Rotate( FVec3.Forward() ), FVec3.FromTuple(
					LegacyToBlenderVector(
						legacy.Rotate( FVec3.LegacyForward() ).ToTuple(),
					),
				) );
			}
		},
	);
} );
