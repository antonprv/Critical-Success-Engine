// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { CSEntityPool } from "../Source/Engine/Core/EntityPool";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import { RigidBody } from "../Source/Engine/Components/Physics/PhysicsBodies";
import {
	FixedCamera,
} from "../Source/Engine/Components/Camera/CameraComponent";
import { ToRuntimeScene } from "../Source/Engine/Scenes/SceneCoordinates";
import { EPhysOpType } from "../Source/Workers/Common/CommonEnums";
import {
	Launch,
	SdfCannon,
} from "../../../Perf/PerfSuite/Source/Scripts/SdfCannon";
import { BallGun } from "../../../Perf/PerfSuite/Source/Scripts/BallGun";
import { Orbit } from "../../../Perf/PerfSuite/Source/Scripts/Orbit";
import { Flyover } from "../../../Perf/PerfSuite/Source/Scripts/Flyover";
import { Spin } from "../../../Perf/PerfSuite/Source/Scripts/Spin";
import { Shuttle } from "../../../Perf/PerfSuite/Source/Scripts/Shuttle";
import { MakeEngine } from "./engine";

function Close( actual: readonly number[], expected: readonly number[] ): void {
	actual.forEach(
		( value, i ) => expect( value ).toBeCloseTo( expected[i]!, 6 ),
	);
}

describe( "Native PerfSuite motion", () => {
	for ( const coordinateVersion of [1, 2] as const ) {
		it(
			`restores version ${ coordinateVersion } XYZ velocity data into a `
				+ "native live vector",
			() => {
				const props = JSON.parse(
					JSON.stringify( { Velocity: new FVec3( 2, 3, 5 ) } ),
				);
				const source = {
					id: "s",
					name: "S",
					description: "",
					coordinateVersion,
					entities: [
						Ent(
							"Ball",
							[Comp( RigidBody ), Comp( Launch, props )],
						),
					],
				};
				const before = JSON.stringify( source );
				const ready = ToRuntimeScene( source );
				expect( ToRuntimeScene( ready ) ).toEqual( ready );
				const t = MakeEngine(),
					ball = t.world.Spawn(
						ready.entities[0]!,
					),
					launch = ball.RequireComponent( Launch );
				expect( launch.Velocity ).toBeInstanceOf( FVec3 );
				expect( launch.Velocity.ToTuple() )
					.toEqual(
						coordinateVersion === 1 ? [2, -5, 3] : [2, 3, 5],
					);
				t.world.FlushLifecycle();
				expect(
					t.Commands()
						.find(
							c => c.operation === EPhysOpType.SetLinearVelocity,
						),
				)
					.toMatchObject(
						{
							velocity: coordinateVersion === 1
								? [2, 3, 5]
								: [2, 5, -3],
						},
					);
				const retained = launch.Velocity,
					input = new FVec3( 7, 11, 13 );
				launch.Velocity = input;input.X = 99;
				expect( launch.Velocity ).toBe( retained );
				expect( retained.ToTuple() ).toEqual( [7, 11, 13] );
				expect( JSON.stringify( source ) ).toBe( before );
			},
		);

		it(
			`keeps version ${ coordinateVersion } orbit height and the `
				+ "original phase direction",
			() => {
				const source = {
					id: "s",
					name: "S",
					description: "",
					coordinateVersion,
					entities: [
						Ent(
							"Light",
							[
								Comp(
									Orbit,
									{
										Center: [2, 3, 5],
										Radius: 2,
										Phase: .4,
										Speed: .25,
									},
								),
							],
						),
					],
				};
				const before = JSON.stringify( source ),
					ready = ToRuntimeScene(
						source,
					);
				expect( ToRuntimeScene( ready ) ).toEqual( ready );
				const t = MakeEngine(),
					actor = t.world.Spawn( ready.entities[0]! );
				actor.RequireComponent( Orbit ).Update( .8 );
				Close(
					actor.Transform.Position.ToTuple(),
					coordinateVersion === 1
						? [2 + Math.cos( .6 ) * 2, -5 - Math.sin( .6 ) * 2, 3]
						: [2 + Math.cos( .6 ) * 2, 3 - Math.sin( .6 ) * 2, 5],
				);
				expect( JSON.stringify( source ) ).toBe( before );
			},
		);
	}

	it(
		"relaunches pooled bodies natively and resets lifetime after reuse",
		() => {
			const t = MakeEngine(),
				pool = new CSEntityPool(
					t.world,
					() => Ent(
						"Shot",
						[Comp( RigidBody ), Comp( Launch, { Life: .1 } )],
					),
					{ MaxSize: 1 },
				);
			const first = pool.Acquire(
				new FVec3( 2, 3, 5 ),
				e => e.RequireComponent( Launch ).Velocity = new FVec3(
					2,
					3,
					5,
				),
			);t.world.FlushLifecycle();
			expect( t.Commands().map( c => c.operation ) )
				.toEqual(
					[EPhysOpType.SpawnBody, EPhysOpType.SetLinearVelocity],
				);
			pool.Release( first );
			const again = pool.Acquire(
				new FVec3( 7, 11, 13 ),
				e => e.RequireComponent( Launch ).Velocity = new FVec3(
					-7,
					11,
					13,
				),
			);
			expect( again ).toBe( first );
			expect(
				t.Commands()
					.find( c => c.operation === EPhysOpType.SetLinearVelocity ),
			).toMatchObject( { velocity: [-7, 13, -11] } );
			again.RequireComponent( Launch ).Update( .05 );
			expect( again.Active ).toBe( true );
			again.RequireComponent( Launch ).Update( .06 );
			expect( again.Active ).toBe( false );
			pool.Acquire( new FVec3() );
			again.RequireComponent( Launch ).Update( .05 );
			expect( again.Active ).toBe( true );
		},
	);

	it(
		"constructs native gun and cannon velocities at their native origins",
		() => {
			for ( const type of [BallGun, SdfCannon] ) {
				const t = MakeEngine(),
					emitter = t.world.Spawn(
						Ent(
							"Emitter",
							[
								type === BallGun
									? Comp( BallGun )
									: Comp( SdfCannon ),
							],
							{ coordinateVersion: 2, position: [2, 3, 5] },
						),
					);
				const gun = type === BallGun
					? emitter.RequireComponent( BallGun )
					: emitter.RequireComponent( SdfCannon );
				gun.Update( gun.Every );
				const shot = t.world.FindByName(
						"Shot",
					)!,
					velocity = shot.RequireComponent( Launch ).Velocity;
				expect( shot.Transform.Position.ToTuple() )
					.toEqual( [2, 3, 5] );
				Close(
					velocity.ToTuple(),
					type === BallGun ? [0, 40, .5] : [0, 26, 2.3],
				);
			}
		},
	);

	it(
		"moves flyover, spin and shuttle through native poses without changing "
			+ "their paths",
		() => {
			const t = MakeEngine(),
				camera = t.world.Spawn(
					Ent(
						"Camera",
						[
							Comp( FixedCamera ),
							Comp( Flyover, { Radius: 10, Height: 7 } ),
						],
					),
				);
			camera.RequireComponent( Flyover ).Update( 2 );
			Close(
				camera.Transform.Position.ToTuple(),
				[Math.cos( .5 ) * 10, -Math.sin( .5 ) * 10, 7],
			);
			Close(
				camera.RequireComponent( FixedCamera ).LookAt,
				[Math.cos( .85 ) * 10, -Math.sin( .85 ) * 10, 0],
			);
			expect( camera.RequireComponent( FixedCamera ).GetPose( 0 ).basis )
				.toBe( "blender" );
			const spinner = t.world.Spawn(
				Ent( "Spin", [Comp( Spin, { Speed: 1 } )] ),
			);spinner.RequireComponent( Spin ).Update( Math.PI / 2 );
			Close(
				spinner.Transform.Rotation.Rotate( FVec3.Forward() ).ToTuple(),
				[-1, 0, 0],
			);
			const shuttle = t.world.Spawn(
				Ent(
					"Shuttle",
					[Comp( Shuttle, { Speed: 10, Reach: 2 } )],
					{ coordinateVersion: 2, position: [2, 3, 5] },
				),
			);shuttle.RequireComponent( Shuttle ).Update( .3 );
			expect( shuttle.Transform.Position.ToTuple() ).toEqual( [4, 3, 5] );
			shuttle.RequireComponent( Shuttle ).Update( .1 );
			expect( shuttle.Transform.Position.ToTuple() ).toEqual( [3, 3, 5] );
		},
	);
} );
