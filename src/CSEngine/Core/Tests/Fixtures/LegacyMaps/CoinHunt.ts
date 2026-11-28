// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import { ECollisionLayer } from "@cse/core/Engine/Core/CollisionLayer";
import {
	Comp,
	Ent,
	type FEntityManifest,
	type FSceneManifest,
} from "@cse/core/Engine/Core/EntityManifest";
import { MeshForShape, Meshes, Shapes } from "@cse/core/Engine/Core/Shapes";
import {
	CameraComponent,
} from "@cse/core/Engine/Components/Camera/CameraComponent";
import { Follower } from "@cse/core/Engine/Components/Follower";
import { MeshRenderer } from "@cse/core/Engine/Components/MeshRenderer";
import {
	MoverComponent,
} from "@cse/core/Engine/Components/Mover/MoverComponent";
import {
	KinematicBody,
} from "@cse/core/Engine/Components/Physics/PhysicsBodies";
import { FQuat } from "@cse/core/Engine/Math/Quat";
import { FVec3, type FVec3Tuple } from "@cse/core/Engine/Math/Vec3";
import { StaticBox } from "@cse/core/Engine/Scenes/SceneHelpers";
import { Coin, FallRespawn, GameRules } from "../../../../../Templates/CoinHunt/Source/Scripts/CoinHunt";
import {
	HudText,
	PlatformMover,
	Spinner,
} from "@cse/core/Engine/Gameplay/Scripts";
import { CSharp } from "@cse/core/Engine/Components/CSharp";

// <<coin
// a cylinder lies along Z; turn it into a coin on its edge
const StandingUp = FQuat.FromAxisAngle( FVec3.Right(), FMath.PI / 2 ).ToTuple();
// pickup radius - a bit generous on purpose
const CoinShape = Shapes.Sphere( 0.6 );
const LiftShape = Shapes.Box( 4, 4, 0.4 );
const PlayerShape = Shapes.Capsule( 0.5, 2 );

function CoinAt( index: number, position: FVec3Tuple ): FEntityManifest {
	return Ent( `Coin ${ index }`, [
		Comp(
			MeshRenderer,
			{ Mesh: Meshes.Cylinder( 0.35, 0.08 ), Color: [1, 0.82, 0.2] },
		),
		Comp( Spinner, { RadiansPerSecond: 2.5 } ),
		Comp( Coin, { Shape: CoinShape } ),
	], { position, rotation: StandingUp, tags: ["coin"] } );
}
// >>

// <<coin-positions
const CoinPositions: FVec3Tuple[] = [
	// on the floor
	[-9, -9, 1], [9, -9, 1], [-10, -3, 1], [0, 9, 1], [10, 8, 1],
	// on the hop blocks (block top + 1 m, because the player's origin is its
	// centre)
	[4, 0, 2], [8, 0, 2.5],
	// on the raised deck at the top of the ramp
	[-6, 8.8, 3.75],
	// above the lift: ride it up and jump
	[2, 9, 4.6],
];
// >>

/**
 * A small complete game on top of the engine: collect every coin before the
 * clock runs out. Uses the character mover, triggers, kinematic platforms,
 * script-to-script messaging by entity name, HUD lines, toasts and a scene
 * reload. Guide: docs/en/guides/07-coin-hunt.md
 */
export const CoinHuntScene: FSceneManifest = {
	id: "coin-hunt",
	name: "Coin Hunt (sample game)",
	description:
		"Collect all 9 coins in 60 seconds. Ramp, hop blocks and a lift. R "
			+ "restarts.",
	coordinateVersion: 2,
	gravity: [0, 0, -20],
	clearColor: [0.45, 0.62, 0.8],
	// Its controls: the project's input manifest "CoinHunt"
	// (Content/Input/CoinHunt.input.json).
	input: "CoinHunt",
	entities: [
		//#region Arena
		StaticBox( "Floor", [26, 26, 1], [0, 0, -0.5], [0.45, 0.55, 0.4] ),
		StaticBox(
			"Wall North",
			[26, 1, 3],
			[0, 12.5, 1.5],
			[0.35, 0.38, 0.45],
		),
		StaticBox(
			"Wall South",
			[26, 1, 3],
			[0, -12.5, 1.5],
			[0.35, 0.38, 0.45],
		),
		StaticBox(
			"Wall West",
			[1, 24, 3],
			[-12.5, 0, 1.5],
			[0.35, 0.38, 0.45],
		),
		StaticBox(
			"Wall East",
			[1, 24, 3],
			[12.5, 0, 1.5],
			[0.35, 0.38, 0.45],
		),

		StaticBox( "Hop Block 1m", [3, 3, 1], [4, 0, 0.5], [0.7, 0.5, 0.45] ),
		StaticBox(
			"Hop Block 1.5m",
			[3, 3, 1.5],
			[8, 0, 0.75],
			[0.7, 0.55, 0.4],
		),
		StaticBox(
			"Ramp",
			[4, 8, 0.4],
			[-6, 3, 1.2],
			[0.5, 0.5, 0.55],
			{ rotationX: ( 20 * FMath.PI ) / 180 },
		),
		StaticBox( "Deck", [4, 4, 0.4], [-6, 8.8, 2.55], [0.5, 0.5, 0.55] ),

		// Order matters: PlatformMover moves the Transform, THEN KinematicBody
		// tells the physics world where it is now.
		Ent( "Lift", [
			Comp(
				MeshRenderer,
				{ Mesh: MeshForShape( LiftShape ), Color: [0.85, 0.7, 0.25] },
			),
			Comp(
				PlatformMover,
				{ Axis: [0, 0, 1], Distance: 1.5, PeriodSeconds: 6 },
			),
			Comp(
				KinematicBody,
				{ Shape: LiftShape, Layer: ECollisionLayer.World },
			),
		], { position: [2, 9, 1.6] } ),
		//#endregion

		...CoinPositions.map(
			( position, index ) => CoinAt( index + 1, position ),
		),

		// <<player-rules
		//#region Player, camera, rules
		Ent( "Player", [
			Comp(
				MeshRenderer,
				{ Mesh: MeshForShape( PlayerShape ), Color: [0.9, 0.9, 0.95] },
			),
			// before the mover - see FallRespawn
			Comp( FallRespawn, { KillZ: -8, SpawnPoint: [0, -8, 1.2] } ),
			Comp( MoverComponent, { CameraName: "Camera" } ),
		], { position: [0, -8, 1.2], tags: ["player"] } ),

		Ent( "Forward Marker", [
			Comp(
				MeshRenderer,
				{ Mesh: Meshes.Box( 0.2, 1, 0.2 ), Color: [0.9, 0.3, 0.25] },
			),
			Comp( Follower, { TargetName: "Player", Offset: [0, 0.5, 0] } ),
		] ),

		Ent(
			"Camera",
			[
				Comp(
					CameraComponent,
					{
						TargetName: "Player",
						EyeHeight: 0.6,
						ThirdPerson: true,
						ArmLength: 5,
					},
				),
			],
		),

		Ent( "Game", [
			Comp( GameRules, { TimeLimitSeconds: 60 } ),
			// written in C#: Source/Scripts/StreakTracker.cs
			CSharp( "StreakTracker", { StreakSeconds: 3 } ),
		] ),
		// >>

		Ent(
			"Hints",
			[
				Comp(
					HudText,
					{ Lines: ["WASD move   Space jump   V camera   Esc menu"] },
				),
			],
		),
		//#endregion
	],
};
