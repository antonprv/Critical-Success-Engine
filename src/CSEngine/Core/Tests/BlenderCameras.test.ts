// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import {
	CameraComponent,
	FixedCamera,
} from "../Source/Engine/Components/Camera/CameraComponent";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import { FQuat } from "../Source/Engine/Math/Quat";
import {
	WriteBlenderPose,
	WriteLegacyPose,
} from "../Source/Engine/Math/WorldBasis";
import { CSRenderService } from "../Source/Engine/Services/RenderService";
import type {
	FCameraPose,
} from "../Source/Workers/Protocol/RenderGameLogicProtocol";
import type {
	FFlatTransform,
} from "../Source/Workers/Protocol/TransformProtocol";
import { FakePort } from "./Harness";
import { MakeEngine } from "./engine";

function Close( actual: readonly number[], expected: readonly number[] ): void {
	actual.forEach(
		( value, i ) => expect( value ).toBeCloseTo( expected[i]!, 5 ),
	);
}

describe( "Blender camera boundaries", () => {
	for ( const [yaw, pitch, direction] of [
		[0, 0, [0, 1, 0]], [90, 0, [-1, 0, 0]], [-90, 0, [1, 0, 0]],
		[180, 0, [0, -1, 0]], [0, 90, [0, 0, 1]], [0, -90, [0, 0, -1]],
	] as const ) {
		it(
			`aims and extends the arm at yaw ${ yaw }, pitch ${ pitch }`,
			() => {
				const t = MakeEngine();
				const entity = t.world.Spawn(
					Ent( "Camera", [Comp( CameraComponent, {
						TargetName: "Absent", ThirdPerson: true, ArmLength: 4,
						Yaw: yaw,
						Pitch: pitch,
					} )] ),
				);
				t.world.FlushLifecycle();
				entity.Transform.Teleport( new FVec3( 2, 3, 5 ) );
				const camera = entity.RequireComponent( CameraComponent );
				Close( camera.GetForwardDirection().ToTuple(), direction );
				const pose = camera.GetPose( 0 );
				expect( pose.basis ).toBe( "blender" );
				Close(
					pose.transform.slice( 0, 3 ),
					direction.map( ( v, i ) => [2, 3, 5][i]! - v * 4 ),
				);
				Close(
					FQuat.FromTuple(
						pose.transform.slice( 3 ) as [
							number,
							number,
							number,
							number,
						],
					)
						.Rotate( FVec3.Forward() )
						.ToTuple(),
					direction,
				);
			},
		);
	}

	it(
		"aims a fixed camera at native world targets on every signed axis",
		() => {
			const t = MakeEngine();
			const entity = t.world.Spawn(
				Ent( "Camera", [Comp( FixedCamera )] ),
			);
			t.world.FlushLifecycle();
			entity.Transform.Teleport( new FVec3( 2, 3, 5 ) );
			const camera = entity.RequireComponent( FixedCamera );

			for ( const direction of [
				FVec3.Right(),
				FVec3.Forward(),
				FVec3.Up(),
			] ) {
				for ( const sign of [-1, 1] ) {
					const forward = direction.Mul( sign );
					camera.LookAt = entity.Transform.Position.Add( forward )
						.ToTuple();
					const pose = camera.GetPose( 0 );
					Close( pose.transform.slice( 0, 3 ), [2, 3, 5] );
					Close(
						FQuat.FromTuple(
							pose.transform.slice( 3 ) as [
								number,
								number,
								number,
								number,
							],
						)
							.Rotate( FVec3.Forward() )
							.ToTuple(),
						forward.ToTuple(),
					);
				}
			}
		},
	);

	it(
		"packs native and untagged custom cameras into either frame basis once",
		() => {
			const render = new CSRenderService(
				new FakePort() as unknown as MessagePort,
			);
			const native: FFlatTransform = [
				2,
				3,
				5,
				...FQuat.FromYawPitch( 0.7, -0.4 ).ToTuple(),
			];
			const legacy: FFlatTransform = [...native];
			WriteLegacyPose( native, 0, legacy, 0 );
			for ( const source of ["blender", undefined] as const ) {
				const camera: FCameraPose = {
					transform: [...( source ? native : legacy )],
					fov: 1,
					...( source ? { basis: source } : {} ),
				};
				const before = [...camera.transform];

				for ( const frameBasis of ["blender", undefined] as const ) {
					const buffer = new ArrayBuffer( 9 * 8 );
					render.PostFrame(
						1,
						0,
						buffer,
						camera,
						null,
						0,
						undefined,
						undefined,
						false,
						frameBasis,
					);
					Close(
						[...new Float64Array( buffer )],
						[1, ...( frameBasis ? native : legacy ), 1],
					);
					expect( camera.transform ).toEqual( before );
				}
			}
			const roundTrip = [...legacy];
			WriteBlenderPose( legacy, 0, roundTrip, 0 );
			Close( roundTrip, native );
		},
	);
} );
