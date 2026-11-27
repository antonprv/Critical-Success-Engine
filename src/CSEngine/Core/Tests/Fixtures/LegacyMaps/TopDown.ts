// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	Comp,
	Ent,
	type FEntityManifest,
	type FSceneManifest,
} from "@cse/core/Engine/Core/EntityManifest";
import { MeshForShape, Meshes, Shapes } from "@cse/core/Engine/Core/Shapes";
import {
	StrategyCamera,
} from "@cse/core/Engine/Components/Camera/StrategyCamera";
import { MeshRenderer } from "@cse/core/Engine/Components/MeshRenderer";
import {
	MoverComponent,
} from "@cse/core/Engine/Components/Mover/MoverComponent";
import { HudText } from "@cse/core/Engine/Gameplay/Scripts";
import { StaticBox } from "@cse/core/Engine/Scenes/SceneHelpers";
import { PadCounter, VisitPad } from "../../../../../Templates/TopDown/Source/Scripts/Pads";
import { TopDownCameraSetup } from "../../../../../Templates/TopDown/Source/Scripts/TopDownCameraSetup";
import { CSharp } from "@cse/core/Engine/Components/CSharp";

const Wall: [number, number, number] = [0.3, 0.33, 0.38];
const PlayerShape = Shapes.Capsule( 0.5, 2 );

/** A pad in each corner of the arena. */
function Pads(): FEntityManifest[] {
	return [[-10, 10], [10, 10], [-10, -10], [10, -10]].map(
		( [x, y], i ) => Ent( `Pad ${ i + 1 }`, [
			Comp(
				MeshRenderer,
				{ Mesh: Meshes.Box( 3, 3, 0.05 ), Color: [0.2, 0.55, 0.9] },
			),
			Comp( VisitPad, { Shape: Shapes.Box( 3, 3, 2 ) } ),
		], { position: [x!, y!, 0.03], tags: ["pad"] } ),
	);
}

export const TopDownScene: FSceneManifest = {
	id: "top-down",
	name: "Top-down arena",
	description:
		"Seen from above, as in Baldur's Gate 3: walk onto the pad in every "
			+ "corner. Middle-drag moves the view, Q/E turn it, the wheel "
			+ "zooms.",
	// The cursor stays visible: the view is moved with the mouse, not turned by
	// it. Esc opens the menu.
	cursor: "free",
	coordinateVersion: 2,
	gravity: [0, 0, -20],
	clearColor: [0.2, 0.22, 0.26],
	// Its controls: the project's input manifest "TopDown"
	// (Content/Input/TopDown.input.json).
	input: "TopDown",
	entities: [
		StaticBox( "Floor", [28, 28, 1], [0, 0, -0.5], [0.42, 0.46, 0.4] ),
		StaticBox( "Wall North", [28, 1, 2], [0, 13.5, 1], Wall ),
		StaticBox( "Wall South", [28, 1, 2], [0, -13.5, 1], Wall ),
		StaticBox( "Wall West", [1, 26, 2], [-13.5, 0, 1], Wall ),
		StaticBox( "Wall East", [1, 26, 2], [13.5, 0, 1], Wall ),
		StaticBox( "Block 1", [3, 3, 1.5], [0, 6, 0.75], Wall ),
		StaticBox( "Block 2", [3, 3, 1.5], [0, -6, 0.75], Wall ),
		...Pads(),
		Ent( "Player", [
			Comp(
				MeshRenderer,
				{ Mesh: MeshForShape( PlayerShape ), Color: [0.95, 0.85, 0.3] },
			),
			Comp( MoverComponent, { CameraName: "Camera" } ),
		], { position: [0, 0, 1.2], tags: ["player"] } ),
		// Looks down at the player; middle-drag moves the view, Q/E turn it,
		// the wheel zooms, Home (or walking) brings it back. Its zoom, pitch
		// and edge scrolling come from the TopDownCamera data asset
		// (Content/Data/TopDownCamera.csedata).
		Ent(
			"Camera",
			[
				Comp( TopDownCameraSetup ),
				Comp(
					StrategyCamera,
					{ TargetName: "Player", EyeHeight: 0.6 },
				),
			],
		),
		Ent( "Rules", [
			Comp( PadCounter ),
			// written in C#: Source/Scripts/VisitTimer.cs
			CSharp( "VisitTimer" ),
		] ),
		Ent(
			"Hints",
			[
				Comp(
					HudText,
					{
						Lines: [
							"WASD move   Space jump   Middle-drag move the "
								+ "view   Q/E rotate the view   Wheel zoom",
							"Home back to the player   Esc - menu / scene "
								+ "select",
						],
					},
				),
			],
		),
	],
};
