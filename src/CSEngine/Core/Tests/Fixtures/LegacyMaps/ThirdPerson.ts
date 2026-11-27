// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	Comp,
	Ent,
	type FEntityManifest,
	type FSceneManifest,
} from "@cse/core/Engine/Core/EntityManifest";
import { MeshForShape, Shapes } from "@cse/core/Engine/Core/Shapes";
import {
	CameraComponent,
} from "@cse/core/Engine/Components/Camera/CameraComponent";
import { MeshRenderer } from "@cse/core/Engine/Components/MeshRenderer";
import {
	MoverComponent,
} from "@cse/core/Engine/Components/Mover/MoverComponent";
import { HudText } from "@cse/core/Engine/Gameplay/Scripts";
import { StaticBox } from "@cse/core/Engine/Scenes/SceneHelpers";
import { CameraDistance } from "../../../../../Templates/ThirdPerson/Source/Scripts/CameraDistance";
import { DistanceHud } from "../../../../../Templates/ThirdPerson/Source/Scripts/DistanceHud";
import { CSharp } from "@cse/core/Engine/Components/CSharp";

const Grey: [number, number, number] = [0.45, 0.47, 0.5];
const Wall: [number, number, number] = [0.3, 0.33, 0.38];
const PlayerShape = Shapes.Capsule( 0.5, 2 );

/** A walled arena with steps and a deck to climb. */
function Arena(): FEntityManifest[] {
	return [
		StaticBox( "Floor", [30, 30, 1], [0, 0, -0.5], [0.48, 0.55, 0.45] ),
		StaticBox( "Wall North", [30, 1, 4], [0, 14.5, 2], Wall ),
		StaticBox( "Wall South", [30, 1, 4], [0, -14.5, 2], Wall ),
		StaticBox( "Wall West", [1, 28, 4], [-14.5, 0, 2], Wall ),
		StaticBox( "Wall East", [1, 28, 4], [14.5, 0, 2], Wall ),
		StaticBox( "Step 1", [3, 3, 0.4], [6, 4, 0.2], Grey ),
		StaticBox( "Step 2", [3, 3, 0.8], [6, 7, 0.4], Grey ),
		StaticBox( "Deck", [6, 4, 1.2], [6, 11, 0.6], [0.6, 0.5, 0.35] ),
		StaticBox( "Pillar", [1.5, 1.5, 3], [-5, 5, 1.5], Wall ),
	];
}

export const ThirdPersonScene: FSceneManifest = {
	id: "third-person",
	name: "Third person arena",
	description:
		"A character seen from behind: the camera arm shortens against walls. "
			+ "WASD/Space/mouse, V first person.",
	coordinateVersion: 2,
	gravity: [0, 0, -20],
	clearColor: [0.55, 0.68, 0.82],
	// Its controls: the project's input manifest "ThirdPerson"
	// (Content/Input/ThirdPerson.input.json).
	input: "ThirdPerson",
	entities: [
		...Arena(),
		Ent( "Player", [
			Comp(
				MeshRenderer,
				{ Mesh: MeshForShape( PlayerShape ), Color: [0.9, 0.9, 0.95] },
			),
			Comp( MoverComponent, { CameraName: "Camera" } ),
			// written in C#: Source/Scripts/WalkMilestones.cs
			CSharp( "WalkMilestones", { MilestoneMeters: 25 } ),
		], { position: [0, -6, 1.2], tags: ["player"] } ),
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
						Pitch: -15,
					},
				),
				Comp( CameraDistance ),
			],
		),
		// The game's own HUD (distance walked): a UI document.
		Ent( "Hud", [Comp( DistanceHud )] ),
		Ent(
			"Hints",
			[
				Comp(
					HudText,
					{
						Lines: [
							"WASD move   Space jump   Mouse look   V first "
								+ "person",
							"Esc - menu / scene select",
						],
					},
				),
			],
		),
	],
};
