// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import {
	FixedCamera,
} from "../Source/Engine/Components/Camera/CameraComponent";
import { Follower } from "../Source/Engine/Components/Follower";
import {
	Comp,
	Ent,
	type FSceneManifest,
} from "../Source/Engine/Core/EntityManifest";
import { FQuat } from "../Source/Engine/Math/Quat";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import { ToRuntimeScene } from "../Source/Engine/Scenes/SceneCoordinates";
import { MakeEngine } from "./engine";
import { MakeWorld } from "./helpers";

function Close( actual: readonly number[], expected: readonly number[] ): void {
	actual.forEach(
		( value, index ) => expect( value ).toBeCloseTo( expected[index]!, 6 ),
	);
}

describe( "Native fixed camera and follower properties", () => {
	it(
		"keeps component defaults when a legacy scene omits vector properties",
		() => {
			const source: FSceneManifest = {
				id: "defaults", name: "Defaults", description: "",
				coordinateVersion: 1,
				entities: [Ent( "Actor", [
					Comp( FixedCamera, { FovDegrees: 45 } ),
					Comp( Follower, { TargetName: "Target" } ),
				] )],
			};
			const ready = ToRuntimeScene( source );
			const [camera, follower] = ready.entities[0]!.components;
			expect( camera )
				.toMatchObject(
					{ coordinateVersion: 2, props: { FovDegrees: 45 } },
				);
			expect( camera!.props ).not.toHaveProperty( "LookAt" );
			expect( follower )
				.toMatchObject(
					{ coordinateVersion: 2, props: { TargetName: "Target" } },
				);
			expect( follower!.props ).not.toHaveProperty( "Offset" );
			expect( ToRuntimeScene( ready ) ).toEqual( ready );
		},
	);

	it(
		"follows the interpolated native physics pose rather than the latest "
			+ "pose",
		() => {
			const { world } = MakeWorld(
				{ Time: { RenderStep: 1.5 } as never },
			);
			const target = world.Spawn( Ent( "Target", [] ) );
			target.Transform.PushPhysicsPose(
				new FVec3( 2, 3, 5 ),
				FQuat.Identity(),
				1,
			);
			target.Transform.PushPhysicsPose(
				new FVec3( 6, 11, 13 ),
				FQuat.FromYawPitch( Math.PI / 2, 0 ),
				2,
			);
			const marker = world.Spawn(
				Ent(
					"Marker",
					[
						Comp(
							Follower,
							{ TargetName: "Target", Offset: [1, 0, 2] },
							{ coordinateVersion: 2 },
						),
					],
				),
			);
			marker.RequireComponent( Follower ).Update( 0 );
			Close(
				marker.Transform.Position.ToTuple(),
				[4 + Math.SQRT1_2, 7 + Math.SQRT1_2, 11],
			);
			Close(
				marker.Transform.Rotation.ToTuple(),
				FQuat.FromYawPitch( Math.PI / 4, 0 ).ToTuple(),
			);
		},
	);

	for ( const coordinateVersion of [1, 2] as const ) {
		it(
			`prepares version ${ coordinateVersion } properties exactly once `
				+ "and preserves the source",
			() => {
				const source: FSceneManifest = {
					id: "fields", name: "Fields", description: "",
					coordinateVersion,
					entities: [Ent( "Actor", [
						Comp(
							FixedCamera,
							{ LookAt: [2, 3, 5], FovDegrees: 45 },
						),
						Comp(
							Follower,
							{ Offset: [7, 11, 13], TargetName: "Target" },
						),
					], { coordinateVersion: 2, position: [17, 19, 23] } )],
				};
				const before = JSON.stringify( source );
				const ready = ToRuntimeScene( source );
				expect(
					ready.entities[0]!.components.map(
						c => c.coordinateVersion,
					),
				).toEqual( [2, 2] );
				expect( ready.entities[0]!.components[0]!.props ).toEqual( {
					LookAt: coordinateVersion === 1 ? [2, -5, 3] : [2, 3, 5],
					FovDegrees: 45,
				} );
				expect( ToRuntimeScene( ready ) ).toEqual( ready );
				const t = MakeEngine();
				const actor = t.world.Spawn( ready.entities[0]! );
				expect( actor.RequireComponent( Follower ).Offset ).toEqual(
					coordinateVersion === 1 ? [7, -13, 11] : [7, 11, 13],
				);
				expect( actor.Transform.Position.ToTuple() )
					.toEqual( [17, 19, 23] );
				expect( JSON.stringify( source ) ).toBe( before );
			},
		);
	}

	it(
		"uses explicit native property overrides in legacy direct spawns",
		() => {
			const t = MakeEngine();
			const actor = t.world.Spawn(
				Ent(
					"Camera",
					[
						Comp(
							FixedCamera,
							{ LookAt: [2, 3, 5] },
							{ coordinateVersion: 2 },
						),
					],
					{ coordinateVersion: 1, position: [7, 11, 13] },
				),
			);
			const camera = actor.RequireComponent( FixedCamera );
			const pose = camera.GetPose( 0 );
			const rotation = FQuat.FromTuple(
				[
					pose.transform[3],
					pose.transform[4],
					pose.transform[5],
					pose.transform[6],
				],
			);
			const direction = FVec3.FromTuple( camera.LookAt )
				.Sub( actor.Transform.Position )
				.Normalized();
			Close(
				rotation.Rotate( FVec3.Forward() ).ToTuple(),
				direction.ToTuple(),
			);
			expect( camera.LookAt ).toEqual( [2, 3, 5] );
		},
	);

	it(
		"follows native yaw and offsets, including world-space offsets and "
			+ "live edits",
		() => {
			const t = MakeEngine();
			const rotation = FQuat.FromYawPitch( Math.PI / 2, 0 );
			t.world.Spawn(
				Ent(
					"Target",
					[],
					{
						coordinateVersion: 2,
						position: [7, 11, 13],
						rotation: rotation.ToTuple(),
					},
				),
			);
			const actor = t.world.Spawn(
				Ent(
					"Marker",
					[
						Comp(
							Follower,
							{ TargetName: "Target", Offset: [2, 3, 5] },
							{ coordinateVersion: 2 },
						),
					],
				),
			);
			const follower = actor.RequireComponent( Follower );
			follower.Update( 0 );
			Close( actor.Transform.Position.ToTuple(), [4, 13, 18] );
			Close( actor.Transform.Rotation.ToTuple(), rotation.ToTuple() );
			follower.FollowRotation = false;
			follower.Update( 0 );
			Close( actor.Transform.Position.ToTuple(), [9, 14, 18] );
			Close( actor.Transform.Rotation.ToTuple(), [0, 0, 0, 1] );
			follower.Offset = [1, 0, 2];
			follower.Update( 0 );
			Close( actor.Transform.Position.ToTuple(), [8, 11, 15] );
		},
	);

	it( "restores serialized property markers without converting again", () => {
		const source: FSceneManifest = {
			id: "s",
			name: "S",
			description: "",
			entities: [Ent( "Actor", [
				Comp( FixedCamera, { LookAt: [2, 3, 5] } ),
				Comp( Follower, { Offset: [7, 11, 13] } ),
			] )],
		};
		const ready = ToRuntimeScene( source );
		const data = JSON.parse( JSON.stringify( ready ) ) as FSceneManifest;
		data.entities[0]!.components.forEach(
			( c, i ) => {
				c.type = source.entities[0]!.components[i]!.type;
			},
		);
		expect( ToRuntimeScene( data ) ).toEqual( ready );
	} );
} );
