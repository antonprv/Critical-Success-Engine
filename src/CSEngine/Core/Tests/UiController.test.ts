// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { beforeEach, describe, expect, it } from "vitest";

import { CSUiController, EUiPhase } from "../Source/Workers/Ui/UiController";
import * as ControllerApi from "../Source/Workers/Ui/UiController";
import * as ProgressApi from "../Source/Ui/components/XpProgressVariant";
import type {
	FUiToGameLogicMessage,
	FUiToMainMessage,
} from "../Source/Workers/Protocol/UiProtocol";
import { EMenuMode, EUiMsg } from "../Source/Workers/Common/CommonEnums";
import * as CommonEnums from "../Source/Workers/Common/CommonEnums";
import { ChannelBatch } from "./ChannelBatches";

const scenes = [
	{ id: "a", name: "A", description: "" },
	{ id: "b", name: "B", description: "" },
];

it( "exports canonical worker enums and legacy aliases", () => {
	expect( CommonEnums ).toHaveProperty( "EPhysShape.TriangleMesh", 5 );
	expect( CommonEnums ).toHaveProperty( "EPhysBodyType.Kinematic", 2 );
	expect( CommonEnums ).toHaveProperty( "EPhysObjectKind.Projectile", 3 );
	expect( CommonEnums ).toHaveProperty( "EPhysOpType.BindRenderPose", 16 );
	expect( CommonEnums ).toHaveProperty( "EPhysQueryType.AwakeState", 2 );
	expect( CommonEnums ).toHaveProperty( "EPhysState.Paused", 5 );
	expect( CommonEnums ).toHaveProperty( "ERendMesh.Light", 6 );
	expect( CommonEnums ).toHaveProperty( "ERendOpType.Sync", 7 );
	expect( CommonEnums ).toHaveProperty( "EInputEvtType.KeyDown", 0 );
	expect( CommonEnums ).toHaveProperty( "EInputEvtType.Gamepad", 8 );
	expect( CommonEnums ).toHaveProperty( "ESoundType.Pcm", 0 );
	expect( CommonEnums ).toHaveProperty( "ESoundType.Encoded", 1 );
	expect( CommonEnums ).toHaveProperty( "ESoundAction.PlaySound", 0 );
	expect( CommonEnums ).toHaveProperty( "ERenderMsg.Init", 0 );
	expect( CommonEnums ).toHaveProperty( "ERenderMsg.SyncAck", 6 );
	expect( CommonEnums ).toHaveProperty( "EGameLogicMsg.Init", 0 );
	expect( CommonEnums ).toHaveProperty( "EGameLogicMsg.PrepareForExit", 5 );
	expect( CommonEnums ).toHaveProperty( "EPhysicsMsg.Init", 0 );
	expect( CommonEnums ).toHaveProperty( "EPhysicsMsg.SetRunning", 1 );
	expect( CommonEnums ).toHaveProperty( "ESdfMsg.Init", 0 );
	expect( CommonEnums ).toHaveProperty( "EAudioMsg.Init", 0 );
	for ( const [api, current, legacy] of [
		[CommonEnums, "EPhysShape", "PhysShape"],
		[CommonEnums, "EPhysBodyType", "PhysBodyType"],
		[CommonEnums, "EPhysObjectKind", "PhysObjectKind"],
		[CommonEnums, "EPhysOpType", "PhysOpType"],
		[CommonEnums, "EPhysQueryType", "PhysQueryType"],
		[CommonEnums, "EPhysState", "PhysState"],
		[CommonEnums, "ERendMesh", "RendMesh"],
		[CommonEnums, "ERendOpType", "RendOpType"],
		[CommonEnums, "ERenderMsg", "RenderMsg"],
		[CommonEnums, "EGameLogicMsg", "GameLogicMsg"],
		[CommonEnums, "EPhysicsMsg", "PhysicsMsg"],
		[CommonEnums, "ESdfMsg", "SdfMsg"],
		[CommonEnums, "EAudioMsg", "AudioMsg"],
		[CommonEnums, "EInputEvtType", "InputEvtType"],
		[CommonEnums, "ESoundType", "SoundType"],
		[CommonEnums, "ESoundAction", "SoundAction"],
	] as const ) {
		expect( Reflect.get( api, current ) )
			.toBe( Reflect.get( api, legacy ) );
	}
} );

it( "exports canonical UI protocol enums", () => {
	expect( CommonEnums ).toHaveProperty( "EUiMsg.Init", 0 );
	expect( CommonEnums ).toHaveProperty( "EUiMsg.SetTouch", 19 );
	expect( CommonEnums ).toHaveProperty( "EMenuMode.Start", 0 );
	expect( CommonEnums ).toHaveProperty( "EMenuMode.Paused", 1 );
	for ( const [api, current, legacy] of [
		[CommonEnums, "EUiMsg", "UiMsg"],
		[CommonEnums, "EMenuMode", "MenuMode"],
	] as const ) {
		expect( Reflect.get( api, current ) )
			.toBe( Reflect.get( api, legacy ) );
	}
} );

it( "exports canonical UI enums for the existing values", () => {
	expect( ControllerApi ).toHaveProperty( "EUiPhase.Booting", 0 );
	expect( [
		EUiPhase.Booting, EUiPhase.Loading, EUiPhase.AwaitingLock,
		EUiPhase.Playing, EUiPhase.Menu,
	] ).toEqual( [0, 1, 2, 3, 4] );
	expect( ProgressApi ).toHaveProperty( "EXpProgressVariant.Boot", "boot" );
	expect( ProgressApi ).toHaveProperty( "EXpProgressVariant.Luna", "luna" );
	for ( const [api, current, legacy] of [
		[ControllerApi, "EUiPhase", "UiPhase"],
		[ProgressApi, "EXpProgressVariant", "XpProgressVariant"],
	] as const ) {
		expect( Reflect.get( api, current ) )
			.toBe( Reflect.get( api, legacy ) );
	}
} );

describe( "UiController (pause / loading / pointer-lock state machine)", () => {
	let toMain: FUiToMainMessage[];
	let toGame: FUiToGameLogicMessage[];
	let ui: CSUiController;

	const of = <T extends { type: EUiMsg; }>( list: T[], type: EUiMsg ): T[] => (
		list.filter( ( m ) => m.type === type )
	);

	beforeEach( () => {
		toMain = [];
		toGame = [];
		ui = new CSUiController(
			( m ) => toMain.push( m ),
			( m ) => toGame.push( m ),
		);
		ui.OnGameLogicMessage( { type: EUiMsg.Scenes, scenes } );
	} );

	/**
	 * Boot + first scene done, browser granted the pointer lock -> the game is
	 * running.
	 */
	const startPlaying = (): void => {
		ui.OnGameLogicMessage(
			{
				type: EUiMsg.LoadProgress,
				sceneId: "a",
				label: "x",
				fraction: 0.5,
			},
		);
		ui.OnGameLogicMessage( { type: EUiMsg.LoadFinished, sceneId: "a" } );
		ui.OnMainMessage( { type: EUiMsg.PointerLock, locked: true } );
	};

	it(
		"shows the loading overlay at boot and asks for the pointer lock when "
			+ "the first scene is ready",
		() => {
			expect( ui.State.loading.visible ).toBe( true );
			ui.OnGameLogicMessage(
				{
					type: EUiMsg.LoadProgress,
					sceneId: "a",
					label: "Spawning",
					fraction: 0.5,
				},
			);
			expect( ui.State.loading )
				.toEqual( { visible: true, label: "Spawning", fraction: 0.5 } );

			ui.OnGameLogicMessage( { type: EUiMsg.LoadFinished, sceneId: "a" } );
			expect( ui.State.loading.visible ).toBe( false );
			expect( ui.State.menu.currentSceneId ).toBe( "a" );
			expect( of( toMain, EUiMsg.RequestPointerLock ) ).toHaveLength( 1 );
		},
	);

	it(
		"falls back to the 'Play' menu when the browser refuses the first "
			+ "pointer lock (no user gesture yet)",
		() => {
			ui.OnGameLogicMessage( { type: EUiMsg.LoadFinished, sceneId: "a" } );
			ui.OnMainMessage( { type: EUiMsg.PointerLockFailed } );

			expect( ui.State.menu )
				.toMatchObject( { visible: true, mode: EMenuMode.Start } );
		},
	);

	it(
		"gives the game input while the pointer is locked, takes it back and "
			+ "shows the menu on Esc",
		() => {
			startPlaying();
			expect( ui.State.menu.visible ).toBe( false );
			expect( toGame )
				.toContainEqual( { type: EUiMsg.SetCapture, enabled: true } );

			toGame.length = 0;
			// browser released it (Esc)
			ui.OnMainMessage( { type: EUiMsg.PointerLock, locked: false } );

			expect( toGame )
				.toContainEqual( { type: EUiMsg.SetCapture, enabled: false } );
			expect( ui.State.menu )
				.toMatchObject( { visible: true, mode: EMenuMode.Paused } );
		},
	);

	it(
		"scene switch: hides the menu, shows loading, forwards the request, "
			+ "and re-requests the lock when done",
		() => {
			startPlaying();
			ui.OnMainMessage( { type: EUiMsg.PointerLock, locked: false } );
			toGame.length = 0;
			toMain.length = 0;

			ui.OnMainMessage( { type: EUiMsg.SelectScene, sceneId: "b" } );
			expect( ui.State.menu.visible ).toBe( false );
			expect( ui.State.loading.visible ).toBe( true );
			expect( toGame )
				.toContainEqual( { type: EUiMsg.LoadScene, sceneId: "b" } );
			expect( toGame )
				.toContainEqual( { type: EUiMsg.SetCapture, enabled: false } );

			ui.OnGameLogicMessage(
				{
					type: EUiMsg.LoadProgress,
					sceneId: "b",
					label: "Working",
					fraction: 0.4,
				},
			);
			ui.OnGameLogicMessage( { type: EUiMsg.LoadFinished, sceneId: "b" } );
			expect( ui.State.loading.visible ).toBe( false );
			expect( ui.State.menu.currentSceneId ).toBe( "b" );
			expect( of( toMain, EUiMsg.RequestPointerLock ) ).toHaveLength( 1 );

			// Browser says no (the click's user activation expired): back to
			// the menu, one click returns control.
			ui.OnMainMessage( { type: EUiMsg.PointerLockFailed } );
			expect( ui.State.menu )
				.toMatchObject( { visible: true, mode: EMenuMode.Paused } );

			ui.OnMainMessage( { type: EUiMsg.PointerLock, locked: true } );
			expect( ui.State.menu.visible ).toBe( false );
			expect( toGame )
				.toContainEqual( { type: EUiMsg.SetCapture, enabled: true } );
		},
	);

	it( "ignores a second scene request while one is loading", () => {
		startPlaying();
		ui.OnMainMessage( { type: EUiMsg.PointerLock, locked: false } );
		ui.OnMainMessage( { type: EUiMsg.SelectScene, sceneId: "b" } );
		toGame.length = 0;

		ui.OnMainMessage( { type: EUiMsg.SelectScene, sceneId: "a" } );
		expect( of( toGame, EUiMsg.LoadScene ) ).toHaveLength( 0 );
	} );

	it(
		"a failed refusal during loading does not pop the menu over the "
			+ "loading screen",
		() => {
			startPlaying();
			ui.OnMainMessage( { type: EUiMsg.PointerLock, locked: false } );
			ui.OnMainMessage( { type: EUiMsg.SelectScene, sceneId: "b" } );

			ui.OnMainMessage( { type: EUiMsg.PointerLockFailed } );
			expect( ui.State.menu.visible ).toBe( false );
		},
	);

	it( "a load failure brings the menu back and tells the player", () => {
		startPlaying();
		ui.OnMainMessage( { type: EUiMsg.PointerLock, locked: false } );
		ui.OnMainMessage( { type: EUiMsg.SelectScene, sceneId: "b" } );
		toMain.length = 0;

		ui.OnGameLogicMessage(
			{ type: EUiMsg.LoadFailed, sceneId: "b", message: "boom" },
		);
		expect( ui.State.loading.visible ).toBe( false );
		expect( ui.State.menu.visible ).toBe( true );
		expect(
			of( toMain, EUiMsg.Toast )
				.some(
					( t ) => String( ( t as { message: string; } ).message )
						.includes( "boom" ),
				),
		).toBe( true );
	} );

	it( "forwards HUD lines and toasts", () => {
		ui.OnGameLogicMessage( { type: EUiMsg.Hud, lines: ["a", "b"] } );
		expect( ui.State.hud.lines ).toEqual( ["a", "b"] );
		ui.OnGameLogicMessage( { type: EUiMsg.Toast, message: "hi" } );
		expect( toMain ).toContainEqual( { type: EUiMsg.Toast, message: "hi" } );
	} );

	it(
		"a script-initiated reload while the pointer is locked goes straight "
			+ "back to playing (and Esc still opens the menu)",
		() => {
			startPlaying(); // locked
			toMain.length = 0;

			ui.OnGameLogicMessage(
				{
					type: EUiMsg.LoadProgress,
					sceneId: "a",
					label: "Reloading",
					fraction: 0.3,
				},
			);
			expect( ui.State.loading.visible ).toBe( true );
			ui.OnGameLogicMessage( { type: EUiMsg.LoadFinished, sceneId: "a" } );

			expect( ui.State.loading.visible ).toBe( false );
			expect( ui.Phase ).toBe( EUiPhase.Playing );
			// already locked: nothing to ask for
			expect( of( toMain, EUiMsg.RequestPointerLock ) ).toHaveLength( 0 );

			// Esc
			ui.OnMainMessage( { type: EUiMsg.PointerLock, locked: false } );
			expect( ui.State.menu )
				.toMatchObject( { visible: true, mode: EMenuMode.Paused } );
		},
	);
} );

describe( "UiController: plugin channels", () => {
	it( "passes channel messages both ways, untouched", () => {
		const toMain: FUiToMainMessage[] = [];
		const toGame: FUiToGameLogicMessage[] = [];
		const ui = new CSUiController(
			( m ) => toMain.push( m ),
			( m ) => toGame.push( m ),
		);
		// batches of plugin messages pass through as they are
		const fromGame = ChannelBatch( [["ui", { op: "show", id: "Hud" }]] );
		const fromPage = ChannelBatch( [["ui", { op: "event", id: "Hud" }]] );
		ui.OnGameLogicMessage( { type: EUiMsg.Channel, batch: fromGame } );
		ui.OnMainMessage( { type: EUiMsg.Channel, batch: fromPage } );
		expect( toMain )
			.toContainEqual( { type: EUiMsg.Channel, batch: fromGame } );
		expect( toGame ).toEqual( [{ type: EUiMsg.Channel, batch: fromPage }] );
	} );
} );

describe(
	"UiController: scenes with a free cursor (a strategy or top-down view)",
	() => {
		let toMain: FUiToMainMessage[];
		let toGame: FUiToGameLogicMessage[];
		let ui: CSUiController;
		const of = <T extends { type: EUiMsg; }>(
			list: T[],
			type: EUiMsg,
		): T[] => (
			list.filter( ( m ) => m.type === type )
		);
		const capture = () => of( toGame, EUiMsg.SetCapture ).at( -1 );

		beforeEach( () => {
			toMain = [];
			toGame = [];
			ui = new CSUiController(
				( m ) => toMain.push( m ),
				( m ) => toGame.push( m ),
			);
			ui.OnGameLogicMessage(
				{
					type: EUiMsg.Scenes,
					scenes: [
						{ id: "a", name: "A", description: "" },
						{ id: "b", name: "B", description: "" },
					],
				},
			);
		} );

		it(
			"at boot the start menu shows (no mouse to take); Play starts the "
				+ "game "
			+ "without taking the mouse",
			() => {
				ui.OnGameLogicMessage(
					{ type: EUiMsg.LoadFinished, sceneId: "a", cursor: "free" },
				);
				expect( of( toMain, EUiMsg.RequestPointerLock ) ).toEqual( [] );
				expect( ui.State.cursor ).toBe( "free" );
				expect( [ui.State.menu.visible, ui.State.menu.mode] )
					.toEqual( [true, EMenuMode.Start] );
				ui.OnMainMessage( { type: EUiMsg.Resume } );
				expect( [ui.Phase, ui.State.menu.visible] )
					.toEqual( [EUiPhase.Playing, false] );
				expect( capture() )
					.toEqual( { type: EUiMsg.SetCapture, enabled: true } );
			},
		);

		it(
			"Esc on the page pauses into the menu; Resume goes back; Pause "
				+ "outside "
			+ "play does nothing",
			() => {
				ui.OnMainMessage( { type: EUiMsg.Pause } ); // still booting
				expect( ui.State.menu.visible ).toBe( false );
				ui.OnGameLogicMessage(
					{ type: EUiMsg.LoadFinished, sceneId: "a", cursor: "free" },
				);
				ui.OnMainMessage( { type: EUiMsg.Resume } );
				ui.OnMainMessage( { type: EUiMsg.Pause } );
				expect( [ui.State.menu.visible, ui.State.menu.mode] )
					.toEqual( [true, EMenuMode.Paused] );
				expect( capture() )
					.toEqual( { type: EUiMsg.SetCapture, enabled: false } );
				ui.OnMainMessage( { type: EUiMsg.Resume } );
				expect( ui.Phase ).toBe( EUiPhase.Playing );
			},
		);

		it(
			"after a game has started, a free-cursor scene picked from the "
				+ "menu "
			+ "plays straight away",
			() => {
				ui.OnGameLogicMessage(
					{ type: EUiMsg.LoadFinished, sceneId: "a", cursor: "free" },
				);
				ui.OnMainMessage( { type: EUiMsg.Resume } );
				ui.OnMainMessage( { type: EUiMsg.Pause } );
				ui.OnMainMessage( { type: EUiMsg.SelectScene, sceneId: "b" } );
				ui.OnGameLogicMessage(
					{ type: EUiMsg.LoadFinished, sceneId: "b", cursor: "free" },
				);
				expect( [ui.Phase, ui.State.menu.visible] )
					.toEqual( [EUiPhase.Playing, false] );
				expect( capture() )
					.toEqual( { type: EUiMsg.SetCapture, enabled: true } );
			},
		);

		it(
			"coming from a scene that held the mouse, a free-cursor scene lets "
				+ "it "
			+ "go - and that is not a pause",
			() => {
				ui.OnGameLogicMessage(
					{ type: EUiMsg.LoadFinished, sceneId: "a" },
				);
				// playing scene a, mouse held
				ui.OnMainMessage( { type: EUiMsg.PointerLock, locked: true } );
				// a script loaded b (mouse still held)
				ui.OnGameLogicMessage(
					{ type: EUiMsg.LoadFinished, sceneId: "b", cursor: "free" },
				);
				expect( of( toMain, EUiMsg.ExitPointerLock ) ).toHaveLength( 1 );
				ui.OnMainMessage( { type: EUiMsg.PointerLock, locked: false } );
				expect( [ui.Phase, ui.State.menu.visible] )
					.toEqual( [EUiPhase.Playing, false] );
				expect( capture() )
					.toEqual( { type: EUiMsg.SetCapture, enabled: true } );
				expect( ui.State.cursor ).toBe( "free" );
				// back to a held-mouse scene: it asks for the mouse again
				ui.OnGameLogicMessage(
					{ type: EUiMsg.LoadFinished, sceneId: "a" },
				);
				expect( ui.State.cursor ).toBe( "locked" );
				expect( of( toMain, EUiMsg.RequestPointerLock ).length )
					.toBeGreaterThan( 0 );
			},
		);
	},
);

describe(
	"UiController: the touch scheme plays every scene without taking the mouse",
	() => {
		let toMain: FUiToMainMessage[];
		let toGame: FUiToGameLogicMessage[];
		let ui: CSUiController;
		const of = <T extends { type: EUiMsg; }>(
			list: T[],
			type: EUiMsg,
		): T[] => (
			list.filter( ( m ) => m.type === type )
		);

		beforeEach( () => {
			toMain = [];
			toGame = [];
			ui = new CSUiController(
				( m ) => toMain.push( m ),
				( m ) => toGame.push( m ),
			);
			ui.OnGameLogicMessage(
				{
					type: EUiMsg.Scenes,
					scenes: [{ id: "a", name: "A", description: "" }],
				},
			);
		} );

		it(
			"with touch on, a scene that would take the mouse starts on Play "
			+ "without it; the page's pause pauses",
			() => {
				ui.OnMainMessage( { type: EUiMsg.SetTouch, enabled: true } );
				// a "locked" scene
				ui.OnGameLogicMessage(
					{ type: EUiMsg.LoadFinished, sceneId: "a" },
				);
				expect( of( toMain, EUiMsg.RequestPointerLock ) ).toEqual( [] );
				expect( [ui.State.menu.visible, ui.State.menu.mode] )
					.toEqual( [true, EMenuMode.Start] );
				ui.OnMainMessage( { type: EUiMsg.Resume } );
				expect( ui.Phase ).toBe( EUiPhase.Playing );
				ui.OnMainMessage( { type: EUiMsg.Pause } );
				expect( [ui.State.menu.visible, ui.State.menu.mode] )
					.toEqual( [true, EMenuMode.Paused] );
				// not a pause of its own
				ui.OnMainMessage( { type: EUiMsg.PointerLock, locked: false } );
				expect( ui.State.menu.mode ).toBe( EMenuMode.Paused );
			},
		);

		it(
			"turning touch on while the mouse is held lets it go, without "
				+ "pausing; "
			+ "turning it off brings the old rules back",
			() => {
				ui.OnGameLogicMessage(
					{ type: EUiMsg.LoadFinished, sceneId: "a" },
				);
				ui.OnMainMessage( { type: EUiMsg.PointerLock, locked: true } );
				expect( ui.Phase ).toBe( EUiPhase.Playing );
				ui.OnMainMessage( { type: EUiMsg.SetTouch, enabled: true } );
				expect( of( toMain, EUiMsg.ExitPointerLock ) ).toHaveLength( 1 );
				ui.OnMainMessage( { type: EUiMsg.PointerLock, locked: false } );
				expect( [ui.Phase, ui.State.menu.visible] )
					.toEqual( [EUiPhase.Playing, false] );
				ui.OnMainMessage( { type: EUiMsg.SetTouch, enabled: false } );
				// a locked scene without touch: the page's pause means nothing
				ui.OnMainMessage( { type: EUiMsg.Pause } );
				expect( ui.State.menu.visible ).toBe( false );
			},
		);
	},
);
