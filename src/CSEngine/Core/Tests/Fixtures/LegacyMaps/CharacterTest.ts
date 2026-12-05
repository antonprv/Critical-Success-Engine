// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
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
	RigidBody,
	StaticBody,
} from "@cse/core/Engine/Components/Physics/PhysicsBodies";
import { ECollisionLayer } from "@cse/core/Engine/Core/CollisionLayer";
import {
	Comp,
	Ent,
	type FEntityManifest,
	type FSceneManifest,
} from "@cse/core/Engine/Core/EntityManifest";
import { MeshForShape, Meshes, Shapes } from "@cse/core/Engine/Core/Shapes";
import {
	HudText,
	PlatformMover,
	TriggerZone,
} from "@cse/core/Engine/Gameplay/Scripts";
import {
	Shooter,
} from "../../../../../Templates/FirstPerson/Source/Scripts/Shooter";
import {
	DynamicBox,
	DynamicShape,
	StaticBox,
	WedgeTriangles,
} from "@cse/core/Engine/Scenes/SceneHelpers";
import { FpsHud } from "../../../../../Templates/FirstPerson/Source/Scripts/FpsHud";
import { ViewSettings } from "../../../../../Templates/FirstPerson/Source/Scripts/ViewSettings";
import { CSharp } from "@cse/core/Engine/Components/CSharp";

const Grey: [number, number, number] = [0.45, 0.47, 0.5];
const Wall: [number, number, number] = [0.3, 0.33, 0.38];

function Crates(): FEntityManifest[] {
	const crates: FEntityManifest[] = [];
	let index = 0;

	for ( let row = 0; row < 3; row++ ) {
		for ( let column = 0; column < 3 - row; column++ ) {
			crates.push( DynamicBox(
				`Crate ${ ++index }`, [0.8, 0.8, 0.8],
				[-5 + column * 0.9 + row * 0.45, -2, 0.4 + row * 0.8],
				[0.75, 0.55, 0.3],
			) );
		}
	}
	return crates;
}

const PyramidPoints = [
	-0.6, 0.6, 0,
	0.6, 0.6, 0,
	0.6, -0.6, 0,
	-0.6, -0.6, 0,
	0, 0, 1,
];
const PyramidShape = Shapes.ConvexHull( PyramidPoints );
const WedgeShape = Shapes.TriangleMesh( WedgeTriangles( 2 ) );
const PlatformShape = Shapes.Box( 4, 4, 0.4 );
const PlayerShape = Shapes.Capsule( 0.5, 2 );

/**
 * Test ground for the character controller: ramp, hop walls, a lift and a
 * shuttle platform (kinematic bodies that carry the player), pushable crates, a
 * convex-hull rigid body, a triangle-mesh wedge, a trigger zone. Everything
 * physics-related the bridge exposes is used at least once here.
 */
export const CharacterTestScene: FSceneManifest = {
	id: "character-test",
	name: "Character test room",
	description:
		"Capsule character in a room: ramp, hop walls, moving platforms, "
			+ "crates, trigger, projectiles. WASD/Space/mouse, N noclip, 1-5 "
			+ "movement modes, V camera, click to shoot.",
	coordinateVersion: 2,
	gravity: [0, 0, -20],
	clearColor: [0.5, 0.6, 0.72],
	// Its controls: the project's input manifest "FirstPerson"
	// (Content/Input/FirstPerson.input.json).
	input: "FirstPerson",
	entities: [
		//#region Room
		StaticBox( "Floor", [26, 26, 1], [0, 0, -0.5], [0.5, 0.52, 0.5] ),
		StaticBox( "Wall North", [26, 1, 6], [0, 12.5, 3], Wall ),
		StaticBox( "Wall South", [26, 1, 6], [0, -12.5, 3], Wall ),
		StaticBox( "Wall West", [1, 24, 6], [-12.5, 0, 3], Wall ),
		StaticBox( "Wall East", [1, 24, 6], [12.5, 0, 3], Wall ),
		//#endregion

		//#region Terrain
		// Ramp (20 degrees, rising towards +Y) leading to a raised deck.
		StaticBox(
			"Ramp",
			[4, 8, 0.4],
			[-6, 3, 1.2],
			Grey,
			{ rotationX: ( 20 * FMath.PI ) / 180 },
		),
		// Overlap the ramp's upper edge without moving the far edge.
		StaticBox( "Deck", [4, 4.15, 0.4], [-6, 8.725, 2.55], Grey ),
		// Two hop walls: a 1 m and a 1.5 m block to jump onto.
		StaticBox( "Hop Block 1m", [3, 3, 1], [6, -4, 0.5], [0.6, 0.45, 0.45] ),
		StaticBox(
			"Hop Block 1.5m",
			[3, 3, 1.5],
			[6, -8, 0.75],
			[0.6, 0.5, 0.4],
		),

		// Triangle mesh shape (static BVH): a wedge you can walk up.
		Ent( "Wedge", [
			Comp(
				MeshRenderer,
				{ Mesh: MeshForShape( WedgeShape ), Color: [0.5, 0.6, 0.45] },
			),
			Comp(
				StaticBody,
				{ Shape: WedgeShape, Layer: ECollisionLayer.World },
			),
		], { position: [-10, -7, 0] } ),
		//#endregion

		//#region Moving platforms
		Ent( "Lift", [
			Comp(
				MeshRenderer,
				{
					Mesh: MeshForShape( PlatformShape ),
					Color: [0.85, 0.7, 0.25],
				},
			),
			Comp(
				PlatformMover,
				{ Axis: [0, 0, 1], Distance: 1.5, PeriodSeconds: 5 },
			),
			Comp(
				KinematicBody,
				{ Shape: PlatformShape, Layer: ECollisionLayer.World },
			),
		], { position: [5, 6, 1.6] } ),

		Ent( "Shuttle", [
			Comp(
				MeshRenderer,
				{
					Mesh: MeshForShape( PlatformShape ),
					Color: [0.35, 0.75, 0.85],
				},
			),
			Comp(
				PlatformMover,
				{ Axis: [1, 0, 0], Distance: 4, PeriodSeconds: 8 },
			),
			Comp(
				KinematicBody,
				{ Shape: PlatformShape, Layer: ECollisionLayer.World },
			),
		], { position: [0, 8, 0.2] } ),
		//#endregion

		//#region Dynamic props
		...Crates(),
		DynamicShape(
			"Pyramid",
			PyramidShape,
			[-2, 2, 3],
			[0.8, 0.35, 0.6],
			2,
		),
		Ent( "Heavy Ball", [
			Comp(
				MeshRenderer,
				{ Mesh: Meshes.Sphere( 0.6 ), Color: [0.3, 0.3, 0.35] },
			),
			Comp(
				RigidBody,
				{
					Shape: Shapes.Sphere( 0.6 ),
					Mass: 6,
					Layer: ECollisionLayer.Prop,
				},
			),
		], { position: [2, -3, 4] } ),
		//#endregion

		//#region Trigger
		Ent( "Trigger Pad", [
			Comp(
				MeshRenderer,
				{ Mesh: Meshes.Box( 3, 3, 0.05 ), Color: [0.2, 0.6, 0.9] },
			),
			Comp( TriggerZone, { Shape: Shapes.Box( 3, 3, 2 ) } ),
			// written in C#: Source/Scripts/TriggerTally.cs
			CSharp( "TriggerTally", { HudKey: "pad.tally" } ),
		], { position: [-6, -8, 0.03] } ),
		//#endregion

		//#region Player
		Ent( "Player", [
			Comp(
				MeshRenderer,
				{ Mesh: MeshForShape( PlayerShape ), Color: [0.9, 0.9, 0.95] },
			),
			Comp( MoverComponent, { CameraName: "Camera" } ),
			Comp( Shooter ),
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
					{ TargetName: "Player", EyeHeight: 0.6, ArmLength: 4 },
				),
				Comp( ViewSettings ),
			],
		),
		//#endregion

		// The game's own HUD (crosshair, shot counter): a UI document.
		Ent( "Hud", [Comp( FpsHud )] ),
		Ent( "Hints", [Comp( HudText, {
			Lines: [
				"WASD move   Space jump   Mouse look",
				"N noclip   1-5 movement mode   V camera   LMB shoot",
				"Esc - menu / scene select",
			],
		} )] ),
	],
};
