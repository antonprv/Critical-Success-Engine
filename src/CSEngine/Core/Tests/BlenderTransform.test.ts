import { describe, expect, it } from "vitest";
import { Transform } from "../Source/Engine/Core/Transform";
import { TransformStore } from "../Source/Engine/Core/TransformStore";
import { Quat } from "../Source/Engine/Math/Quat";
import { Vec3 } from "../Source/Engine/Math/Vec3";
import { WriteBlenderPose } from "../Source/Engine/Math/WorldBasis";

function Read( transform: Transform, at: number ): number[] {
	const out = new Float64Array( 9 ).fill( 99 );

	transform.WriteInterpolated( at, out, 1 );
	expect( out[0] ).toBe( 99 );
	expect( out[8] ).toBe( 99 );
	return [...out.subarray( 1, 8 )];
}

function Close( actual: readonly number[], expected: readonly number[] ): void {
	expect( actual.length ).toBe( expected.length );
	actual.forEach( ( value, index ) => {
		expect( value ).toBeCloseTo( expected[index]!, 6 );
	} );
}

describe( "Blender Transform", () => {
	for ( const dense of [false, true] ) {
		const mode = dense ? "dense" : "standalone";

		it(
			`${ mode }: writes native positions and rotations without a basis `
				+ "conversion",
			() => {
				const store = dense ? new TransformStore() : null;
				const transform = new Transform( store );
				const rotation = Quat.FromYawPitch( 0.7, -0.4 );

				expect( transform.Basis ).toBe( "blender" );
				transform.Teleport( new Vec3( 2, -3, 5 ), rotation );
				Close( transform.ToFlat(), [2, -3, 5, ...rotation.ToTuple()] );
				Close( Read( transform, 0 ), transform.ToFlat() );
				if ( store ) {
					Close(
						[...store.Poses.subarray( 0, 7 )],
						transform.ToFlat(),
					);
				}
			},
		);

		it(
			`${ mode }: interpolates all axes and retains native history `
				+ "across release",
			() => {
				const store = dense ? new TransformStore() : null;
				const transform = new Transform( store );
				const first = Quat.FromYawPitch( 0.2, -0.1 );
				const last = Quat.FromYawPitch( 0.6, 0.3 );

				transform.PushPhysicsPose( new Vec3( 2, -3, 5 ), first, 1 );
				transform.PushPhysicsPose( new Vec3( 6, 1, 9 ), last, 2 );
				const expected = [
					4,
					-1,
					7,
					...Quat.Slerp( first, last, 0.5 ).ToTuple(),
				];

				Close( Read( transform, 1.5 ), expected );
				if ( store ) {
					const out = new Float64Array( 7 );

					store.History.WriteInterpolated(
						store.HistorySlots[transform.Slot]!, 1.5, out, 0,
					);
					Close( [...out], expected );
				}
				transform.Release();
				if ( store ) {
					new Transform( store ).Teleport(
						new Vec3( 100, 200, 300 ),
					);
				}
				Close( Read( transform, 1.5 ), expected );
				Close( transform.Position.ToTuple(), [6, 1, 9] );
			},
		);

		it(
			`${ mode }: simulated targets and teleport use the same basis`,
			() => {
				const transform = new Transform(
					dense ? new TransformStore() : null,
				);
				const turn = Quat.FromYawPitch( Math.PI / 2, 0 );

				transform.Teleport( new Vec3( 1, 2, 3 ), turn );
				transform.PushTargetPose( 1 );
				transform.PushSimulatedPose( new Vec3( 4, 5, 6 ), turn, 2 );
				Close( Read( transform, 2 ), [4, 5, 6, ...turn.ToTuple()] );
				Close( transform.Position.ToTuple(), [1, 2, 3] );
				transform.Teleport( new Vec3( -1, -2, -3 ), Quat.Identity() );
				Close( Read( transform, 1.5 ), [-1, -2, -3, 0, 0, 0, 1] );
				Close( transform.PreviousPosition.ToTuple(), [-1, -2, -3] );
			},
		);
	}

	it(
		"keeps legacy views explicit while sharing the Blender storage "
			+ "contract",
		() => {
			const store = new TransformStore();
			const transform = new Transform( store, "legacy" );
			const rotation = Quat.FromLegacyYawPitch( 0.4, -0.2 );
			const expected = new Float64Array( 7 );
			const oldPose = [2, 3, -4, ...rotation.ToTuple()];

			WriteBlenderPose( oldPose, 0, expected, 0 );
			transform.PushPhysicsPose( new Vec3( 2, 3, -4 ), rotation, 1 );
			Close( [...store.Poses.subarray( 0, 7 )], [...expected] );
			Close( Read( transform, 1 ), oldPose );
			transform.Release();
			Close( Read( transform, 1 ), oldPose );
		},
	);
} );
