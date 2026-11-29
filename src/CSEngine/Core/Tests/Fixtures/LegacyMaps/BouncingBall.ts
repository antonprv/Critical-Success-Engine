// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ECollisionLayer } from "@cse/core/Engine/Core/CollisionLayer";
import {
	Comp,
	Ent,
	type FSceneManifest,
} from "@cse/core/Engine/Core/EntityManifest";
import { MeshForShape, Shapes } from "@cse/core/Engine/Core/Shapes";
import {
	FixedCamera,
} from "@cse/core/Engine/Components/Camera/CameraComponent";
import { MeshRenderer } from "@cse/core/Engine/Components/MeshRenderer";
import { RigidBody } from "@cse/core/Engine/Components/Physics/PhysicsBodies";
import { StaticBox } from "@cse/core/Engine/Scenes/SceneHelpers";
import { HudText, JumpOnSpace } from "@cse/core/Engine/Gameplay/Scripts";
import { CSharp } from "@cse/core/Engine/Components/CSharp";
import { CLandingToast } from "../../../../../Templates/Blank/Source/Scripts/LandingToast";

const BallShape = Shapes.Sphere( 0.5 );

/**
 * The original demo: one falling ball over a ground slab; Space kicks it
 * upwards.
 */
export const BouncingBallScene: FSceneManifest = {
	id: "bouncing-ball",
	name: "Bouncing ball",
	description:
		"A ball over a ground slab. Space kicks it upwards - the original "
			+ "pipeline smoke test.",
	coordinateVersion: 2,
	gravity: [0, 0, -20],
	clearColor: [0.06, 0.08, 0.12],
	// Its controls: the project's input manifest "Blank"
	// (Content/Input/Blank.input.json).
	input: "Blank",
	entities: [
		StaticBox( "Ground", [10, 10, 1], [0, 0, -0.5], [0.35, 0.4, 0.45] ),

		Ent( "Ball", [
			Comp(
				MeshRenderer,
				{ Mesh: MeshForShape( BallShape ), Color: [0.95, 0.6, 0.2] },
			),
			Comp(
				RigidBody,
				{ Shape: BallShape, Mass: 1, Layer: ECollisionLayer.Prop },
			),
			Comp( JumpOnSpace, { Impulse: 6 } ),
			// written in C#: Source/Scripts/BallWatcher.cs
			CSharp( "BallWatcher", { HudKey: "ball.height" } ),
		], { position: [0, 0, 5] } ),

		Ent(
			"Camera",
			[
				Comp(
					FixedCamera,
					{ LookAt: [0, 0, 1], FovDegrees: 60 },
				),
			],
			{ position: [0, -13, 8.5] },
		),

		Ent(
			"Hints",
			[
				Comp(
					HudText,
					{
						Lines: [
							"Space - kick the ball",
							"Esc - menu / scene select",
						],
					},
				),
				// TypeScript, listening to the C# BallWatcher
				Comp( CLandingToast ),
			],
		),
	],
};
