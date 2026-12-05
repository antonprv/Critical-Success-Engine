// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Answer } from "./SentCommands";
import { describe, expect, it, vi } from "vitest";
import { Cross } from "@cse/datastream";
import {
	CameraComponent,
} from "../Source/Engine/Components/Camera/CameraComponent";
import { MeshRenderer } from "../Source/Engine/Components/MeshRenderer";
import {
	MoverComponent,
} from "../Source/Engine/Components/Mover/MoverComponent";
import {
	CharacterBody,
} from "../Source/Engine/Components/Physics/CharacterBody";
import { RigidBody } from "../Source/Engine/Components/Physics/PhysicsBodies";
import { Projectile } from "../Source/Engine/Components/Physics/Projectile";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { Meshes, Shapes } from "../Source/Engine/Core/Shapes";
import { FQuat } from "../Source/Engine/Math/Quat";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import {
	Coin,
	ECoinHuntState,
	FallRespawn,
	GameRules,
} from "../../../Templates/CoinHunt/Source/Scripts/CoinHunt";
import {
	CrateSpawner,
	Door,
	CSDoubleJumpTrait,
	Hazard,
	LaunchPad,
	Sprint,
} from "../Source/Engine/Gameplay/Recipes";
import {
	HudText,
	JumpOnSpace,
	PlatformMover,
	Spinner,
	TriggerZone,
} from "../Source/Engine/Gameplay/Scripts";
import {
	BulletHit,
	Shooter,
} from "../../../Templates/FirstPerson/Source/Scripts/Shooter";
import {
	DynamicBox,
	DynamicShape,
	StaticBox,
	WedgeTriangles,
} from "../Source/Engine/Scenes/SceneHelpers";
import {
	CBallGun,
	CCrossingsHud,
	CFpsCounter,
	CGreeter,
	CHover,
	CInitialVelocity,
	CLifetime,
} from "../Source/Examples/ComponentExamples";
import { CHealth } from "../Source/Examples/HealthBar";
import { CBumper, CRangeFinder } from "../Source/Examples/PhysicsExamples";
import { CSWindTrait } from "../Source/Examples/PlayerExamples";
import {
	MProfile,
	type FMovementContext,
} from "../Source/Engine/Components/Mover/MovementTypes";
import {
	EPhysOpType,
	EPhysQueryType,
	EUiMsg,
} from "../Source/Workers/Common/CommonEnums";
import type {
	FPhysicsCommand,
} from "../Source/Workers/Protocol/PhysicsGameLogicProtocol";
import { MakeEngine } from "./engine";
import { UiCommands } from "./GameUiFixture";

const find = <T extends EPhysOpType>(
	commands: FPhysicsCommand[],
	operation: T,
): Extract<FPhysicsCommand, { operation: T; }>[] => commands.filter(
	( c ): c is Extract<FPhysicsCommand, { operation: T; }> => (
		c.operation === operation
	),
);
const settle = async (): Promise<void> => {
	await Promise.resolve(); await Promise.resolve();
};

describe( "native component spawn fields", () => {
	it(
		"respawns by Z and uses native points for fall and proximity hazards",
		() => {
			const t = MakeEngine();
			const player = t.world.Spawn( Ent( "Player", [
				Comp( CharacterBody ),
				Comp(
					FallRespawn,
					{ KillZ: -9, SpawnPoint: [2, 3, 5] },
					{ coordinateVersion: 2 },
				),
			], { coordinateVersion: 2, position: [7, -100, 2] } ) );
			const hazard = t.world.Spawn( Ent( "Hazard", [
				Comp(
					Hazard,
					{ Radius: 2, SpawnPoint: [11, 13, 17] },
					{ coordinateVersion: 2 },
				),
			], { coordinateVersion: 2, position: [2, 3, 5] } ) );
			t.world.FlushLifecycle();
			const fall = player.RequireComponent( FallRespawn );
			fall.OnPhysicsUpdate();
			expect( player.Transform.Position.ToTuple() )
				.toEqual( [7, -100, 2] );
			player.Transform.Teleport( new FVec3( 7, 20, -10 ) );
			player.RequireComponent( CharacterBody ).Velocity.Set( 1, 2, -40 );
			fall.OnPhysicsUpdate();
			expect( player.Transform.Position.ToTuple() ).toEqual( [2, 3, 5] );
			expect(
				player.RequireComponent( CharacterBody ).Velocity.ToTuple(),
			)
				.toEqual( [0, 0, 0] );
			hazard.RequireComponent( Hazard ).OnPhysicsUpdate();
			expect( player.Transform.Position.ToTuple() )
				.toEqual( [11, 13, 17] );
			fall.KillY = -12;
			expect( fall.KillZ ).toBe( -12 );
		},
	);

	it( "queues native initial velocity on first use and reuse", () => {
		const t = MakeEngine();
		const ball = t.world.Spawn( Ent( "Ball", [
			Comp( RigidBody, { Shape: Shapes.Sphere( 1 ) } ),
			Comp(
				CInitialVelocity,
				{ Velocity: [2, 3, 5] },
				{ coordinateVersion: 2 },
			),
		] ) );
		t.world.FlushLifecycle();
		expect( find( t.Commands(), EPhysOpType.SetLinearVelocity )[0] )
			.toMatchObject( { velocity: [2, 5, -3] } );
		ball.Active = false;
		ball.RequireComponent( CInitialVelocity ).Velocity = [7, 11, 13];
		ball.Active = true;
		expect( find( t.Commands(), EPhysOpType.SetLinearVelocity ).at( -1 ) )
			.toMatchObject( { velocity: [7, 13, -11] } );
	} );
} );

describe( "sample scripts", () => {
	it( "JumpOnSpace kicks its rigid body up on Space only", () => {
		const t = MakeEngine();
		t.world.Spawn(
			Ent(
				"Ball",
				[
					Comp( RigidBody, { Shape: Shapes.Sphere( 1 ) } ),
					Comp( JumpOnSpace, { Impulse: 9 } ),
				],
			),
		);
		t.world.FlushLifecycle();
		t.input.CapturePlayerInput = true;
		t.Commands();

		t.Frame();
		expect( find( t.Commands(), EPhysOpType.ApplyImpulse ) ).toEqual( [] );
		t.Press( "Space" );
		t.Frame();
		expect( find( t.Commands(), EPhysOpType.ApplyImpulse )[0] )
			.toMatchObject( { impulse: [0, 9, 0] } );
	} );

	it( "JumpOnSpace follows its jump action", () => {
		const t = MakeEngine();
		t.world.Spawn(
			Ent(
				"Ball",
				[
					Comp( RigidBody, { Shape: Shapes.Sphere( 1 ) } ),
					Comp( JumpOnSpace, { Impulse: 9, JumpAction: "Sprint" } ),
				],
			),
		);
		t.world.FlushLifecycle();
		t.input.CapturePlayerInput = true;
		t.Commands();
		t.Press( "Space" );
		t.Frame();
		expect( find( t.Commands(), EPhysOpType.ApplyImpulse ) ).toEqual( [] );
		t.Release( "Space" );
		t.Press( "ShiftLeft" );
		t.Frame();
		expect( find( t.Commands(), EPhysOpType.ApplyImpulse )[0] )
			.toMatchObject( { impulse: [0, 9, 0] } );
	} );

	it(
		"HudText publishes its lines once and only rewrites changed lines",
		() => {
			const t = MakeEngine();
			const hint = t.world.Spawn(
				Ent( "Hints", [Comp( HudText, { Lines: ["one", "two"] } )] ),
			);
			t.world.FlushLifecycle();
			t.Frame();
			t.engine.Ui.Flush( 1000 );
			expect(
				( t.uiMessages( EUiMsg.Hud )[0] as { lines: string[]; } ).lines,
			)
				.toEqual( ["one", "two"] );
			const writes = vi.spyOn( t.engine.Ui, "SetHud" );

			try {
				t.Frame();
				expect( writes ).not.toHaveBeenCalled();
				hint.RequireComponent( HudText ).Lines[1] = "updated";
				t.Frame();
				expect( writes ).toHaveBeenCalledExactlyOnceWith(
					`hint.${ hint.Id }.1`, "updated",
				);
			} finally {
				writes.mockRestore();
			}
		},
	);

	it(
		"TriggerZone recolours its mesh and toasts while somebody stands "
			+ "inside",
		() => {
			const t = MakeEngine();
			const zone = t.world.Spawn(
				Ent(
					"Pad",
					[
						Comp( MeshRenderer, { Mesh: Meshes.Box( 1, 1, 1 ) } ),
						Comp(
							TriggerZone,
							{ IdleColor: [0, 0, 1], ActiveColor: [0, 1, 0] },
						),
					],
				),
			);
			const a = t.world.Spawn( Ent( "A", [] ) ),
				b = t.world.Spawn( Ent( "B", [] ) );
			t.world.FlushLifecycle();
			const component = zone.GetComponent( TriggerZone )!;

			component.OnTriggerEnter( a );
			component.OnTriggerEnter( b );
			expect( zone.GetComponent( MeshRenderer )!.Color )
				.toEqual( [0, 1, 0] );
			component.OnTriggerExit( a );
			// B is still inside
			expect( zone.GetComponent( MeshRenderer )!.Color )
				.toEqual( [0, 1, 0] );
			component.OnTriggerExit( b );
			expect( zone.GetComponent( MeshRenderer )!.Color )
				.toEqual( [0, 0, 1] );
			expect( t.uiMessages( EUiMsg.Toast ).map( ( m ) => m["message"] ) )
				.toEqual(
					[
						"A entered Pad",
						"B entered Pad",
						"A left Pad",
						"B left Pad",
					],
				);
		},
	);

	it( "TriggerZone works on an entity without a mesh", () => {
		const t = MakeEngine();
		const zone = t.world.Spawn( Ent( "Pad", [Comp( TriggerZone )] ) );
		const a = t.world.Spawn( Ent( "A", [] ) );
		t.world.FlushLifecycle();
		expect( () => {
			zone.GetComponent( TriggerZone )!.OnTriggerEnter( a );
			zone.GetComponent( TriggerZone )!.OnTriggerExit( a );
		} ).not.toThrow();
	} );

	it(
		"PlatformMover authors movement targets without inventing completed "
			+ "physics poses",
		() => {
			const t = MakeEngine();
			const e = t.world.Spawn(
				Ent(
					"Lift",
					[
						Comp(
							PlatformMover,
							{ Axis: [0, 2, 0], Distance: 2, PeriodSeconds: 4 },
						),
					],
					{ coordinateVersion: 1, position: [1, 5, 1] },
				),
			);
			t.world.FlushLifecycle();

			for ( let i = 0; i < 60; i++ ) {
				t.Step();
			} // one second = a quarter period: the top of the swing
			expect( e.LegacyTransform.Position.Y ).toBeCloseTo( 7, 1 );
			expect( e.LegacyTransform.Position.X ).toBe( 1 );
			expect( e.LegacyTransform.IsPhysicsDriven ).toBe( false );
			expect( e.LegacyTransform.Interpolates ).toBe( false );
			for ( let i = 0; i < 120; i++ ) {
				t.Step();
			}
			expect( e.LegacyTransform.Position.Y ).toBeCloseTo( 3, 1 );
		},
	);

	it( "Spinner turns its entity around Blender Z", () => {
		const t = MakeEngine();
		const e = t.world.Spawn(
			Ent( "Coin", [Comp( Spinner, { RadiansPerSecond: Math.PI } )] ),
		);
		t.world.FlushLifecycle();
		t.Frame( 0.5 );
		// a quarter... half a turn per second: 90 degrees in 0.5 s
		expect( e.Transform.Rotation.Rotate( FVec3.Forward() ).X )
			.toBeCloseTo( -1 );
	} );

	describe( "Shooter and BulletHit", () => {
		it(
			"a click fires a gravity-affected projectile from the camera along "
				+ "its view",
			() => {
				const t = MakeEngine();
				t.world.Spawn(
					Ent(
						"Camera",
						[Comp( CameraComponent, { TargetName: "Nobody" } )],
						{ coordinateVersion: 1, position: [0, 2, 0] },
					),
				);
				t.world.Spawn(
					Ent( "Player", [Comp( Shooter, { Speed: 30 } )] ),
				);
				t.world.FlushLifecycle();
				t.input.CapturePlayerInput = true;
				// EInputEvtType.PointerDown
				t.input.Handle( { kind: 3, button: 0 } );
				t.Frame();
				t.world.FlushLifecycle();

				const bullet = t.world.FindByName( "Bullet" )!;
				expect( bullet ).toBeDefined();
				const projectile = bullet.GetComponent( Projectile )!;
				expect( projectile.Velocity.Length() ).toBeCloseTo( 30 );
				expect( projectile.Velocity.Y ).toBeCloseTo( 30 );
				expect( projectile.ApplyGravity ).toBe( true );
				// spawned a little in front of the camera
				expect( bullet.LegacyTransform.Position.Z ).toBeCloseTo( -1.2 );
			},
		);

		it( "the shooter follows its fire action", () => {
			const t = MakeEngine();
			t.world.Spawn(
				Ent(
					"Camera",
					[Comp( CameraComponent, { TargetName: "Nobody" } )],
					{ coordinateVersion: 1, position: [0, 2, 0] },
				),
			);
			t.world.Spawn(
				Ent( "Player", [
					Comp( Shooter, { Speed: 30, FireAction: "Jump" } ),
				] ),
			);
			t.world.FlushLifecycle();
			t.input.CapturePlayerInput = true;
			t.input.Handle( { kind: 3, button: 0 } );
			t.Frame();
			t.world.FlushLifecycle();
			expect( t.world.FindByName( "Bullet" ) ).toBeUndefined();
			t.Press( "Space" );
			t.Frame();
			t.world.FlushLifecycle();
			expect( t.world.FindByName( "Bullet" ) ).toBeDefined();
		} );

		it( "nothing happens without a click, or without a camera", () => {
			const t = MakeEngine();
			t.world.Spawn( Ent( "Player", [Comp( Shooter )] ) );
			t.world.FlushLifecycle();
			t.input.CapturePlayerInput = true;
			t.Frame();
			t.input.Handle( { kind: 3, button: 0 } );
			t.Frame(); // clicked, but there is no camera to aim with
			expect( t.world.FindByName( "Bullet" ) ).toBeUndefined();
		} );

		it(
			"BulletHit pushes a rigid body it hit, and does nothing for "
				+ "anything else",
			() => {
				const t = MakeEngine();
				const crate = t.world.Spawn(
					Ent(
						"Crate",
						[Comp( RigidBody, { Shape: Shapes.Box( 1, 1, 1 ) } )],
					),
				);
				const wall = t.world.Spawn( Ent( "Wall", [] ) );
				const bullet = t.world.Spawn(
					Ent(
						"Bullet",
						[
							Comp( Projectile ),
							Comp( BulletHit, { PushStrength: 10 } ),
						],
					),
				);
				t.world.FlushLifecycle();
				bullet.GetComponent( Projectile )!.Velocity.Set( 0, 20, 0 );
				t.Commands();

				const hit = bullet.GetComponent( BulletHit )!;
				hit.OnProjectileHit(
					new FVec3( 0, -1, 0 ),
					new FVec3( 0, -1, 0 ),
					wall,
				);
				hit.OnProjectileHit(
					new FVec3( 0, -1, 0 ),
					new FVec3( 0, -1, 0 ),
					undefined,
				);
				expect( find( t.Commands(), EPhysOpType.ApplyImpulse ) )
					.toEqual( [] );

				hit.OnProjectileHit(
					new FVec3( 0, -1, 0 ),
					new FVec3( 0, -1, 0 ),
					crate,
				);
				expect( find( t.Commands(), EPhysOpType.ApplyImpulse )[0] )
					.toMatchObject(
						{ entityId: crate.Id, impulse: [0, 0, -10] },
					);
			},
		);
	} );
} );


/**
 * GameRules' field the C# StreakTracker fills (@FromCSharp), for tests to play
 * C#.
 */
type WithStreaks = { _streaks: { Best(): number; }; };

describe( "Coin Hunt scripts", () => {
	function Game( limit = 60 ) {
		const t = MakeEngine();
		const player = t.world.Spawn(
			Ent(
				"Player",
				[
					Comp( CharacterBody ),
					Comp( FallRespawn, { KillY: -8, SpawnPoint: [0, 1.2, 8] } ),
				],
				{
					coordinateVersion: 1,
					position: [0, 1.2, 8],
					tags: ["player"],
				},
			),
		);
		const coin = t.world.Spawn(
			Ent(
				"Coin 1",
				[Comp( Coin, { Shape: Shapes.Sphere( 0.6 ) } )],
				{ tags: ["coin"] },
			),
		);
		t.world.Spawn(
			Ent(
				"Coin 2",
				[Comp( Coin, { Shape: Shapes.Sphere( 0.6 ) } )],
				{ tags: ["coin"] },
			),
		);
		const game = t.world.Spawn(
			Ent( "Game", [Comp( GameRules, { TimeLimitSeconds: limit } )] ),
		);
		t.world.FlushLifecycle();
		t.input.CapturePlayerInput = true;
		return { t, player, coin, rules: game.GetComponent( GameRules )! };
	}

	it( "counts the coins by tag and starts the clock", () => {
		const { rules } = Game( 30 );
		expect( rules.Total ).toBe( 2 );
		expect( rules.TimeLeft ).toBe( 30 );
		expect( rules.State ).toBe( ECoinHuntState.Playing );
	} );

	it(
		"collecting every coin wins (and says how fast); collecting after that "
			+ "changes nothing",
		() => {
			const { t, rules } = Game();
			rules.TimeLeft = 45;
			rules.Collect();
			expect( rules.State ).toBe( ECoinHuntState.Playing );
			rules.Collect();
			expect( rules.State ).toBe( ECoinHuntState.Won );
			expect( t.uiMessages( EUiMsg.Toast ).at( -1 )!["message"] )
				.toBe(
					"All coins collected in 15.0 s! Press R to play again.",
				);

			rules.Collect();
			expect( rules.Collected ).toBe( 2 );
		},
	);

	it(
		"answers C# (IRound: coins and seconds left) and, on a win, tells the "
			+ "best streak C# counted (IStreaks); quiet without C# or a streak",
		() => {
			const { t, rules } = Game();
			rules.TimeLeft = 42;
			rules.Collect();
			expect( [rules.CoinsLeft(), rules.SecondsLeft()] )
				.toEqual( [1, 42] );
			const toasts = (): unknown[] => t.uiMessages( EUiMsg.Toast )
				.map( ( m ) => m["message"] );
			// no C# scripts here: asking fails, nothing is said
			rules.Collect();
			expect( toasts().at( -1 ) )
				.toBe(
					"All coins collected in 18.0 s! Press R to play again.",
				);
			const again = Game();
			( again.rules as unknown as WithStreaks )._streaks = {
				Best: () => 1,
			};
			again.rules.Collect();
			again.rules.Collect();
			expect( again.t.uiMessages( EUiMsg.Toast ).at( -1 )!["message"] )
				.toContain( "All coins collected" );
			const third = Game();
			( third.rules as unknown as WithStreaks )._streaks = {
				Best: () => 3,
			};
			third.rules.Collect();
			third.rules.Collect();
			expect( third.t.uiMessages( EUiMsg.Toast ).at( -1 )!["message"] )
				.toBe( "Best streak: x3" );
		},
	);

	it(
		"the clock runs down only while playing and ends the game at zero",
		() => {
			const { t, rules } = Game();
			t.Frame( 10 );
			expect( rules.TimeLeft ).toBeCloseTo( 50 );
			rules.TimeLeft = 0.5;
			t.Frame( 1 );
			expect( rules.State ).toBe( ECoinHuntState.Lost );
			expect( t.uiMessages( EUiMsg.Toast ).at( -1 )!["message"] )
				.toBe( "Time's up! Press R to try again." );
			t.Frame( 5 );
			expect( rules.TimeLeft ).toBe( 0 );
		},
	);

	it(
		"Restart (R) restarts the scene, but only after the game is over",
		() => {
			const { t, rules } = Game();
			t.Press( "KeyR" );
			t.Frame();
			expect( t.scenes.Load ).not.toHaveBeenCalled();
			t.Release( "KeyR" );

			rules.State = ECoinHuntState.Lost;
			t.Press( "KeyR" );
			t.Frame();
			expect( t.scenes.Load ).toHaveBeenCalledWith( "test" );
		},
	);

	it( "Restart with no current scene does nothing", () => {
		const { t, rules } = Game();
		t.scenes.CurrentSceneId = null;
		rules.State = ECoinHuntState.Won;
		t.Press( "KeyR" );
		t.Frame();
		expect( t.scenes.Load ).not.toHaveBeenCalled();
	} );

	it(
		"the HUD is the CoinHuntHud UI document: shown once, its labels "
			+ "changed only when their text changes; leaving hides it",
		() => {
			UiCommands.length = 0;
			const { t, rules } = Game();
			t.Frame();
			const hud = ( widget: string, text: string ) => ( {
				op: "set-text",
				id: "CoinHuntHud",
				widget,
				text,
			} );
			expect( UiCommands )
				.toEqual(
					[
						{ op: "show", id: "CoinHuntHud" },
						hud( "Coins", "Coins: 0 / 2" ),
						hud( "Time", "Time: 60.0" ),
					],
				);
			t.Frame();
			// nothing changed (the clock still reads 60.0)
			expect( UiCommands ).toHaveLength( 3 );

			rules.State = ECoinHuntState.Won;
			t.Frame();
			expect( UiCommands.at( -1 ) )
				.toEqual( hud( "Time", "YOU WIN - R to restart" ) );
			rules.State = ECoinHuntState.Lost;
			t.Frame();
			expect( UiCommands.at( -1 ) )
				.toEqual( hud( "Time", "TIME'S UP - R to restart" ) );
			rules.OnDestroy();
			expect( UiCommands.at( -1 ) )
				.toEqual( { op: "hide", id: "CoinHuntHud" } );

			UiCommands.length = 0;
			Game().rules.OnDestroy(); // never drawn: nothing to hide
			expect( UiCommands ).toEqual( [] );
		},
	);

	it( "a coin is picked up by the player only", () => {
		const { t, player, coin, rules } = Game();
		const other = t.world.Spawn( Ent( "Crate", [] ) );
		t.world.FlushLifecycle();

		coin.GetComponent( Coin )!.OnTriggerEnter( other );
		expect( rules.Collected ).toBe( 0 );
		expect( coin.IsDestroyed ).toBe( false );

		const collected: unknown[] = [];
		t.engine.Stream.Subscribe(
			"Coin.Collected",
			( c ) => collected.push( c ),
		);
		coin.GetComponent( Coin )!.OnTriggerEnter( player );
		expect( rules.Collected ).toBe( 1 );
		expect( coin.IsDestroyed ).toBe( true );
		// on the DataStream too (the C# StreakTracker follows it)
		expect( collected ).toEqual( [{ Coin: coin.Name }] );
	} );

	it( "a coin without a Game entity is simply removed", () => {
		const t = MakeEngine();
		const player = t.world.Spawn(
			Ent( "Player", [], { tags: ["player"] } ),
		);
		const coin = t.world.Spawn( Ent( "Coin", [Comp( Coin )] ) );
		t.world.FlushLifecycle();
		coin.GetComponent( Coin )!.OnTriggerEnter( player );
		expect( coin.IsDestroyed ).toBe( true );
	} );

	it(
		"falling off the arena sends the player back to the spawn point with "
			+ "no momentum",
		() => {
			const { t, player } = Game();
			const body = player.GetComponent( CharacterBody )!;
			body.Velocity.Set( 0, -40, 0 );

			// the simulation reports the player far below the arena
			t.Step( [{ id: player.Id, pos: [3, -20, 3] }] );
			expect( player.LegacyTransform.Position.ToTuple() )
				.toEqual( [0, 1.2, 8] );
			expect( body.Velocity.ToTuple() ).toEqual( [0, 0, 0] );

			t.Commands();
			// standing on the arena: nothing happens
			t.Step( [{ id: player.Id, pos: [0, 1.2, 8] }] );
			expect( find( t.Commands(), EPhysOpType.SetPose ) ).toEqual( [] );
		},
	);
} );

describe( "recipes", () => {
	it(
		"Door rises when the player is near, sinks when away, and waits for a "
			+ "player to exist",
		() => {
			const t = MakeEngine();
			const door = t.world.Spawn(
				Ent(
					"Door",
					[
						Comp(
							Door,
							{ TriggerDistance: 4, OpenHeight: 3, Speed: 60 },
						),
					],
					{ coordinateVersion: 1, position: [0, 2, 0] },
				),
			);
			t.world.FlushLifecycle();
			t.Step();
			// no player yet
			expect( door.LegacyTransform.Position.Y ).toBe( 2 );

			const player = t.world.Spawn(
				Ent(
					"Player",
					[],
					{ coordinateVersion: 1, position: [0, 3, 20] },
				),
			);
			t.world.FlushLifecycle();
			t.Step();
			expect( door.LegacyTransform.Position.Y ).toBe( 2 );

			player.LegacyTransform.Position.Set( 0, 3, 1 );
			for ( let i = 0; i < 4; i++ ) {
				t.Step();
			}
			expect( door.LegacyTransform.Position.Y ).toBeCloseTo( 5 );
			player.LegacyTransform.Position.Set( 0, 3, 30 );
			for ( let i = 0; i < 4; i++ ) {
				t.Step();
			}
			expect( door.LegacyTransform.Position.Y ).toBeCloseTo( 2 );
		},
	);

	it(
		"CrateSpawner drops a crate every interval and removes the oldest "
			+ "beyond the maximum",
		() => {
			const t = MakeEngine();
			t.world.Spawn(
				Ent(
					"Spawner",
					[
						Comp(
							CrateSpawner,
							{ IntervalSeconds: 1, MaxCrates: 2 },
						),
					],
					{ coordinateVersion: 1, position: [0, 8, 0] },
				),
			);
			t.world.FlushLifecycle();
			const crates = () => t.world.Entities.filter(
				( e ) => e.Name === "Crate" && !e.IsDestroyed,
			);

			t.Frame( 0.5 );
			expect( crates() ).toHaveLength( 0 );
			for ( let i = 0; i < 4; i++ ) {
				t.Frame( 1 );
			}
			t.world.FlushLifecycle();
			expect( crates() ).toHaveLength( 2 );
			expect( crates()[0]!.GetComponent( RigidBody ) ).toBeDefined();
		},
	);

	it( "Hazard sends a close player back to the spawn point", () => {
		const t = MakeEngine();
		t.world.Spawn(
			Ent(
				"Spikes",
				[Comp( Hazard, { Radius: 2, SpawnPoint: [0, 1.2, 8] } )],
				{ coordinateVersion: 1, position: [0, 0, 0] },
			),
		);
		t.Step(); // no player: fine
		const player = t.world.Spawn(
			Ent(
				"Player",
				[Comp( CharacterBody )],
				{ coordinateVersion: 1, position: [10, 0, 0] },
			),
		);
		t.world.FlushLifecycle();

		t.Step( [{ id: player.Id, pos: [10, 0, 0] }] );
		expect( player.LegacyTransform.Position.X ).toBe( 10 );
		// the simulation moves the player next to the spikes
		t.Step( [{ id: player.Id, pos: [1, 0, 0] }] );
		expect( player.LegacyTransform.Position.ToTuple() )
			.toEqual( [0, 1.2, 8] );
		expect( t.uiMessages( EUiMsg.Toast ).at( -1 )!["message"] )
			.toBe( "Ouch!" );
	} );

	it(
		"Hazard is harmless to a player without a character body (nothing to "
			+ "teleport)",
		() => {
			const t = MakeEngine();
			t.world.Spawn(
				Ent(
					"Spikes",
					[Comp( Hazard )],
					{ coordinateVersion: 1, position: [0, 0, 0] },
				),
			);
			t.world.Spawn(
				Ent(
					"Player",
					[],
					{ coordinateVersion: 1, position: [0, 0, 0] },
				),
			);
			t.world.FlushLifecycle();
			expect( () => t.Step() ).not.toThrow();
		},
	);

	it( "LaunchPad launches movers and ignores everything else", () => {
		const t = MakeEngine();
		const pad = t.world.Spawn(
			Ent( "Pad", [Comp( LaunchPad, { Speed: 12 } )] ),
		);
		const player = t.world.Spawn(
			Ent( "Player", [Comp( MoverComponent )] ),
		);
		const crate = t.world.Spawn( Ent( "Crate", [] ) );
		t.world.FlushLifecycle();

		pad.GetComponent( LaunchPad )!.OnTriggerEnter( crate );
		expect( player.GetComponent( MoverComponent )!.Velocity.Z ).toBe( 0 );
		pad.GetComponent( LaunchPad )!.OnTriggerEnter( player );
		expect( player.GetComponent( MoverComponent )!.Velocity.Z ).toBe( 12 );
	} );

	it( "Sprint scales the profile's top speed while Shift is held", () => {
		const t = MakeEngine();
		const player = t.world.Spawn(
			Ent(
				"Player",
				[Comp( MoverComponent ), Comp( Sprint, { Multiplier: 2 } )],
			),
		);
		t.world.FlushLifecycle();
		t.input.CapturePlayerInput = true;
		const mover = player.GetComponent( MoverComponent )!;

		t.Frame();
		expect( mover.Profile!.MaxSpeed ).toBe( 7 );
		t.Press( "ShiftLeft" );
		t.Frame();
		expect( mover.Profile!.MaxSpeed ).toBe( 14 );
		t.Release( "ShiftLeft" );
		t.Frame();
		expect( mover.Profile!.MaxSpeed ).toBe( 7 );
	} );

	it(
		"DoubleJumpTrait: air jumps are granted on landing, used once, and "
			+ "never steal a consumed jump",
		() => {
			const trait = new CSDoubleJumpTrait();
			const ctx = (
				over: Partial<FMovementContext>,
			): FMovementContext => ( {
				WishDirection: new FVec3(), JumpRequested: false,
				JumpConsumed: false, Delta: 1 / 60,
				IsOnFloor: false, Gravity: new FVec3( 0, 0, -20 ),
				Profile: new MProfile(), ...over,
			} );
			const v = new FVec3();

			// airborne from the start: no budget yet
			trait.Process( ctx( { JumpRequested: true } ), v, 1 / 60 );
			expect( v.Z ).toBe( 0 );

			trait.Process( ctx( { IsOnFloor: true } ), v, 1 / 60 );
			trait.Process(
				ctx( { JumpRequested: true, JumpConsumed: true } ),
				v,
				1 / 60,
			);
			expect( v.Z ).toBe( 0 );
			trait.Process( ctx( {} ), v, 1 / 60 ); // no request
			expect( v.Z ).toBe( 0 );

			const jump = ctx( { JumpRequested: true } );
			trait.Process( jump, v, 1 / 60 );
			expect( v.Z ).toBeGreaterThan( 5 );
			expect( jump.JumpConsumed ).toBe( true );
			v.Z = 0;
			// used up
			trait.Process( ctx( { JumpRequested: true } ), v, 1 / 60 );
			expect( v.Z ).toBe( 0 );
		},
	);
} );

describe( "guide examples", () => {
	it( "Hover bobs around its starting height", () => {
		const t = MakeEngine();
		const e = t.world.Spawn(
			Ent(
				"Crystal",
				[Comp( CHover, { Amplitude: 1, Speed: 1 } )],
				{ coordinateVersion: 1, position: [0, 3, 0] },
			),
		);
		t.world.FlushLifecycle();
		t.time.Elapsed = Math.PI / 2;
		t.Frame();
		expect( e.LegacyTransform.Position.Y ).toBeCloseTo( 4 );
	} );

	it( "Lifetime destroys its entity after the given time", () => {
		const t = MakeEngine();
		const e = t.world.Spawn(
			Ent( "Puff", [Comp( CLifetime, { Seconds: 1 } )] ),
		);
		t.world.FlushLifecycle();
		t.Frame( 0.6 );
		expect( e.IsDestroyed ).toBe( false );
		t.Frame( 0.6 );
		expect( e.IsDestroyed ).toBe( true );
	} );

	it(
		"InitialVelocity gives a rigid body its starting velocity - after the "
			+ "body exists",
		() => {
			const t = MakeEngine();
			t.world.Spawn(
				Ent(
					"Ball",
					[
						Comp( RigidBody, { Shape: Shapes.Sphere( 1 ) } ),
						Comp( CInitialVelocity, { Velocity: [1, 2, 3] } ),
					],
				),
			);
			t.world.FlushLifecycle();
			expect( t.Commands().map( ( c ) => c.operation ) )
				.toEqual(
					[EPhysOpType.SpawnBody, EPhysOpType.SetLinearVelocity],
				);
		},
	);

	it(
		"BallGun throws a ball along the camera's view, and does nothing "
			+ "without a camera",
		() => {
			const t = MakeEngine();
			t.world.Spawn( Ent( "Gun", [Comp( CBallGun, { Speed: 10 } )] ) );
			t.world.FlushLifecycle();
			t.input.CapturePlayerInput = true;
			t.input.Handle( { kind: 3, button: 0 } );
			t.Frame();
			// no camera
			expect( t.world.FindByName( "Thrown Ball" ) ).toBeUndefined();

			t.world.Spawn(
				Ent(
					"Camera",
					[Comp( CameraComponent, { TargetName: "Nobody" } )],
					{ coordinateVersion: 1, position: [0, 1, 0] },
				),
			);
			t.world.FlushLifecycle();
			t.input.Handle( { kind: 4, button: 0 } );
			t.input.Handle( { kind: 3, button: 0 } );
			t.Frame();
			t.world.FlushLifecycle();
			expect( t.world.FindByName( "Thrown Ball" ) ).toBeDefined();
		},
	);

	it( "BallGun follows its fire action", () => {
		const t = MakeEngine();
		t.world.Spawn(
			Ent(
				"Camera",
				[Comp( CameraComponent, { TargetName: "Nobody" } )],
				{ coordinateVersion: 1, position: [0, 1, 0] },
			),
		);
		t.world.Spawn(
			Ent( "Gun", [
				Comp( CBallGun, { Speed: 10, FireAction: "Jump" } ),
			] ),
		);
		t.world.FlushLifecycle();
		t.input.CapturePlayerInput = true;
		t.input.Handle( { kind: 3, button: 0 } );
		t.Frame();
		t.world.FlushLifecycle();
		expect( t.world.FindByName( "Thrown Ball" ) ).toBeUndefined();
		t.Press( "Space" );
		t.Frame();
		t.world.FlushLifecycle();
		expect( t.world.FindByName( "Thrown Ball" ) ).toBeDefined();
	} );

	it(
		"FpsCounter shows the frame rate, and skips a zero-length frame",
		() => {
			const t = MakeEngine();
			t.world.Spawn( Ent( "Fps", [Comp( CFpsCounter )] ) );
			t.world.FlushLifecycle();
			t.Frame( 0 );
			t.engine.Ui.Flush( 1000 );
			expect( t.uiMessages( EUiMsg.Hud ) ).toEqual( [] );
			t.Frame( 0.02 );
			t.engine.Ui.Flush( 2000 );
			expect(
				( t.uiMessages( EUiMsg.Hud )[0] as { lines: string[]; } ).lines,
			)
				.toEqual( ["FPS: 50"] );
		},
	);

	it( "CrossingsHud shows what crossed to C# in the last frame", () => {
		const t = MakeEngine();
		t.world.Spawn( Ent( "Crossings", [Comp( CCrossingsHud )] ) );
		t.world.FlushLifecycle();
		Cross( 10 );
		Cross( 10 );
		t.Frame( 0.02 );
		t.engine.Ui.Flush( 1000 );
		expect(
			( t.uiMessages( EUiMsg.Hud ).at( -1 ) as { lines: string[]; } )
				.lines,
		)
			.toEqual( ["C#: 2 a frame"] );
	} );

	it( "Greeter greets its target, or complains that there is none", () => {
		const t = MakeEngine();
		t.world.Spawn(
			Ent( "Greeter", [Comp( CGreeter, { TargetName: "Nobody" } )] ),
		);
		t.world.FlushLifecycle();
		expect( t.uiMessages( EUiMsg.Toast )[0]!["message"] )
			.toBe( "Greeter: nobody called \"Nobody\" here" );

		t.world.Spawn(
			Ent( "Player", [], { coordinateVersion: 1, position: [1, 2, 3] } ),
		);
		t.world.Spawn( Ent( "Greeter 2", [Comp( CGreeter )] ) );
		t.world.FlushLifecycle();
		expect( t.uiMessages( EUiMsg.Toast )[1]!["message"] )
			.toBe( "Greeter 2 sees Player at (1.00, -3.00, 2.00)" );
	} );

	it( "Health shows a bar and cannot go below zero", () => {
		const t = MakeEngine();
		const e = t.world.Spawn(
			Ent( "Hero", [Comp( CHealth, { Current: 30 } )] ),
		);
		t.world.FlushLifecycle();
		const health = e.GetComponent( CHealth )!;
		health.Damage( 20 );
		health.Damage( 50 );
		expect( health.Current ).toBe( 0 );
		t.Frame();
		t.engine.Ui.Flush( 1000 );
		expect( t.uiMessages( EUiMsg.Bars )[0] )
			.toEqual(
				{
					type: EUiMsg.Bars,
					bars: [{ id: "hp", label: "HP 0/100", value: 0 }],
				},
			);
	} );

	it( "Bumper pushes rigid bodies away, and ignores other things", () => {
		const t = MakeEngine();
		const bumper = t.world.Spawn(
			Ent(
				"Bumper",
				[Comp( CBumper, { Strength: 4 } )],
				{ coordinateVersion: 1, position: [0, 0, 0] },
			),
		);
		const ball = t.world.Spawn(
			Ent(
				"Ball",
				[Comp( RigidBody, { Shape: Shapes.Sphere( 0.5 ) } )],
				{ coordinateVersion: 1, position: [3, 0, 0] },
			),
		);
		const wall = t.world.Spawn( Ent( "Wall", [] ) );
		t.world.FlushLifecycle();
		t.Commands();

		bumper.GetComponent( CBumper )!.OnCollisionEnter( wall );
		expect( find( t.Commands(), EPhysOpType.ApplyImpulse ) ).toEqual( [] );
		bumper.GetComponent( CBumper )!.OnCollisionEnter( ball );
		const impulse = find( t.Commands(), EPhysOpType.ApplyImpulse )[0]!;
		expect( impulse.entityId ).toBe( ball.Id );
		expect( impulse.impulse[0] ).toBeGreaterThan( 3.5 );
		expect( impulse.impulse[1] ).toBeGreaterThan( 0 );
	} );

	it(
		"RangeFinder asks one question at a time, shows hits and misses",
		async () => {
			const t = MakeEngine();
			t.world.Spawn(
				Ent(
					"Finder",
					[Comp( CRangeFinder, { MaxDistance: 20 } )],
					{ coordinateVersion: 1, position: [0, 1, 0] },
				),
			);
			t.world.FlushLifecycle();
			t.Step();
			t.Step();
			const queries = find( t.Commands(), EPhysOpType.Query );
			expect( queries ).toHaveLength( 1 );
			expect( queries[0]!.query )
				.toMatchObject(
					{ type: EPhysQueryType.SweepSphere, maxDistance: 20,
						origin: [0, 1, 0], direction: [0, 0, -1] },
				);

			t.physics.HandleMessage(
				Answer( {
					queryId: queries[0]!.queryId,
					result: {
						hit: false,
						position: [0, 0, 0],
						point: [0, 0, 0],
						normal: [0, 1, 0],
						distance: 20,
						hitEntityId: 0,
					},
				} ),
			);
			await settle();
			t.Frame();
			t.engine.Ui.Flush( 1000 );
			expect(
				( t.uiMessages( EUiMsg.Hud )[0] as { lines: string[]; } ).lines,
			)
				.toEqual( ["Range: -"] );
		},
	);

	it( "WindTrait pushes only while airborne", () => {
		const trait = new CSWindTrait();
		const ctx = ( onFloor: boolean ): FMovementContext => ( {
			WishDirection: new FVec3(), JumpRequested: false,
			JumpConsumed: false, Delta: 1, IsOnFloor: onFloor,
			Gravity: new FVec3( 0, -20, 0 ), Profile: new MProfile(),
		} );
		const air = new FVec3();
		trait.Process( ctx( false ), air, 1 );
		expect( air.X ).toBe( 3 );
		const ground = new FVec3();
		trait.Process( ctx( true ), ground, 1 );
		expect( ground.X ).toBe( 0 );
	} );
} );

describe( "scene helpers", () => {
	it(
		"StaticBox pairs a box mesh with a box collider; rotations compose",
		() => {
			const plain = StaticBox( "Wall", [1, 2, 3], [0, 0, 0], [1, 1, 1] );
			expect( plain.components.map( ( c ) => c.type.name ) )
				.toEqual( ["CMeshRenderer", "CStaticBody"] );
			expect( plain.rotation ).toBeUndefined();

			const rotation = FQuat.FromAxisAngle( FVec3.Right(), 0.25 ).ToTuple();
			const explicit = StaticBox(
				"Wall", [1, 2, 3], [0, 0, 0], [1, 1, 1],
				{ rotation, rotationX: 0.5, rotationY: 1 },
			);
			expect( explicit.rotation ).toEqual( rotation );

			const tilted = StaticBox(
				"Ramp",
				[1, 1, 1],
				[0, 0, 0],
				[1, 1, 1],
				{ rotationX: 0.5 },
			);
			// composed rotations agree to the last bit or so, not exactly
			FQuat.FromAxisAngle( FVec3.Right(), 0.5 ).ToTuple()
				.forEach(
					( v, i ) => expect( tilted.rotation![i] )
						.toBeCloseTo( v, 12 ),
				);
			const yawed = StaticBox(
				"Wall",
				[1, 1, 1],
				[0, 0, 0],
				[1, 1, 1],
				{ rotationY: 0.5 },
			);
			// composed rotations agree to the last bit or so, not exactly
			FQuat.FromAxisAngle( FVec3.LegacyUp(), 0.5 ).ToTuple()
				.forEach(
					( v, i ) => expect( yawed.rotation![i] )
						.toBeCloseTo( v, 12 ),
				);
		},
	);

	it( "DynamicBox and DynamicShape build rigid props", () => {
		const box = DynamicBox( "Crate", [1, 1, 1], [0, 1, 0], [1, 0, 0], 4 );
		expect( box.components.map( ( c ) => c.type.name ) )
			.toEqual( ["CMeshRenderer", "CRigidBody"] );
		expect( box.components[1]!.props ).toMatchObject( { Mass: 4 } );

		const shape = DynamicShape(
			"Ball",
			Shapes.Sphere( 1 ),
			[0, 1, 0],
			[0, 1, 0],
		);
		expect( shape.components[1]!.props ).toMatchObject( { Mass: 1 } );
	} );

	it(
		"WedgeTriangles: 8 triangles, every face counter-clockwise seen from "
			+ "outside",
		() => {
			const v = WedgeTriangles();
			expect( v ).toHaveLength( 8 * 9 );
			const centre = new FVec3( 2, 0.5, 1.5 );

			for ( let i = 0; i < v.length; i += 9 ) {
				const a = new FVec3( v[i]!, v[i + 1]!, v[i + 2]! ),
					b = new FVec3( v[i + 3]!, v[i + 4]!, v[i + 5]! ),
					c = new FVec3( v[i + 6]!, v[i + 7]!, v[i + 8]! );
				const normal = b.Sub( a ).Cross( c.Sub( a ) );
				expect( normal.Dot( a.Sub( centre ) ) ).toBeGreaterThan( 0 );
			}
		},
	);

} );
