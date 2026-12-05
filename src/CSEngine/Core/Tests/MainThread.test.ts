/* eslint-disable @cse/max-len */
// @vitest-environment jsdom
// @vitest-environment-options {"url": "http://test.invalid/"}
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The main-thread side: page bootstrap (App.ts), the Vue/Quasar UI, the bridges
// between DOM and workers, and worker creation.

import * as AudioApi from "../Source/Audio/AudioPlayer";
import * as AudioBankApi from "../Source/Workers/Audio/AudioBank";
import * as UiStoreApi from "../Source/Ui/UiStore";
import * as UiControllerApi from "../Source/Workers/Ui/UiController";
import * as UiBridgeApi from "../Source/Workers/OrchestratorUtils/UiBridge";
import { Notify } from "quasar";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { nextTick } from "vue";
import { CSAudioPlayer } from "../Source/Audio/AudioPlayer";
import { CreateUi } from "../Source/Ui/CreateUi";
import { CSUiStore } from "../Source/Ui/UiStore";
import {
	EGameLogicMsg,
	EInputEvtType,
	EMenuMode,
	EPhysicsMsg,
	ERenderMsg,
	ESdfMsg,
	ESoundAction,
	ESoundType,
	EUiMsg,
} from "../Source/Workers/Common/CommonEnums";
import {
	CSDomInputBridge,
} from "../Source/Workers/OrchestratorUtils/DomInputBridge";
import type {
	CSGameWorkers,
} from "../Source/Workers/OrchestratorUtils/GameWorkers";
import { CSUiBridge } from "../Source/Workers/OrchestratorUtils/UiBridge";
import { SilenceConsole } from "./helpers";
import type { StreamBatch } from "@cse/datastream";
import { ChannelBatch, ReadChannelBatch } from "./ChannelBatches";

const settle = async (): Promise<void> => {
	await nextTick();
	await new Promise( ( resolve ) => setTimeout( resolve, 30 ) );
	await nextTick();
};

vi.mock( "virtual:cse/project", async ( original ) => ( {
	...await original<typeof import( "virtual:cse/project" )>(),
	MapAssets: [],
} ) );

/** A Worker stand-in that records what is sent to it. */
class FakeWorker {
	public static created: FakeWorker[] = [];

	public readonly sent: {
		message: unknown;
		transfer?: Transferable[] | undefined;
	}[] = [];

	public onmessage: ( ( event: { data: unknown; } ) => void ) | null = null;

	public addEventListener( _type: string, _listener: EventListener ): void {
		// This stand-in does not emit worker messages in these tests.
	}

	public removeEventListener(): void {
		// The stand-in has no listeners to remove.
	}

	public terminated = false;

	public constructor(
		public readonly url: URL,
		public readonly options: WorkerOptions,
	) {
		FakeWorker.created.push( this );
	}

	public postMessage( message: unknown, transfer?: Transferable[] ): void {
		this.sent.push( { message, transfer } );
	}

	public terminate(): void {
		this.terminated = true;
	}
}

/**
 * An AudioContext stand-in: records buffers started, with or without a panner
 * in between.
 */
class FakeAudioContext {
	public static last: FakeAudioContext;

	public readonly destination = { name: "speakers" };

	public readonly started: {
		buffer: unknown;
		via: string;
		position?: number[];
	}[] = [];

	public resumed = 0;

	public suspend = vi.fn( () => Promise.resolve() );

	public decodeAudioData = vi.fn(
		( data: ArrayBuffer ) => Promise.resolve(
			{ decodedFrom: data.byteLength },
		),
	);

	public constructor() {
		FakeAudioContext.last = this;
	}

	public resume(): Promise<void> {
		this.resumed++; return Promise.resolve();
	}

	public createBuffer(
		channels: number,
		length: number,
		sampleRate: number,
	) {
		const data: Float32Array[] = [];

		return {
			channels,
			length,
			sampleRate,
			data,
			copyToChannel: ( channel: Float32Array, index: number ) => {
				data[index] = channel;
			},
		};
	}

	public createBufferSource = () => {
		const context = this as FakeAudioContext;
		const source = {
			buffer: null as unknown,
			target: "" as string,
			position: undefined as number[] | undefined,
			connect(
				node: {
					name?: string;
					positionX?: { value: number; };
					positionY?: { value: number; };
					positionZ?: { value: number; };
					connect?: unknown;
				},
			) {
				if ( node === context.destination ) {
					source.target = "speakers"; return node;
				}
				source.target = "panner";
				source.position = [
					node.positionX!.value,
					node.positionY!.value,
					node.positionZ!.value,
				];
				return { connect: () => context.destination };
			},
			start() {
				context.started.push(
					{
						buffer: source.buffer,
						via: source.target,
						...( source.position
							? { position: source.position }
							: {} ),
					},
				);
			},
		};

		return source;
	};

	public createPanner() {
		return {
			positionX: { value: 0 },
			positionY: { value: 0 },
			positionZ: { value: 0 },
		};
	}
}

beforeEach( () => {
	// Quasar's Platform reads the screen orientation, which jsdom does not
	// implement.
	Object.defineProperty( window.screen, "orientation", {
		configurable: true,
		value: {
			type: "landscape-primary",
			angle: 0,
			addEventListener: () => undefined,
			removeEventListener: () => undefined,
		},
	} );
	FakeWorker.created = [];
	vi.stubGlobal( "Worker", FakeWorker );
	vi.stubGlobal( "AudioContext", FakeAudioContext );
	document.body.innerHTML = "";
} );
afterEach( async () => {
	// Keep the mocks and module instances alive until pending imports settle.
	await vi.dynamicImportSettled();
	vi.doUnmock( "../Source/Workers/Orchestrator" );
	vi.doUnmock( "../Source/Project" );
	vi.resetModules();
	delete ( document as unknown as {
		pointerLockElement?: unknown;
	} ).pointerLockElement;
} );

function LockTo( element: Element | null ): void {
	Object.defineProperty(
		document,
		"pointerLockElement",
		{ configurable: true, get: () => element },
	);
}

describe( "UiStore", () => {
	it(
		"starts in the loading state and merges partial patches per section",
		() => {
			const store = new CSUiStore();
			expect( store.State.loading.visible ).toBe( true );
			expect( store.State.menu.visible ).toBe( false );

			store.ApplyPatch(
				{ loading: { visible: false, label: "x", fraction: 1 } },
			);
			store.ApplyPatch(
				{ menu: { ...store.State.menu, visible: true } },
			);
			store.ApplyPatch(
				{ hud: { visible: true, lines: ["a"], bars: [] } },
			);
			store.ApplyPatch( {} );
			expect( store.State.loading.visible ).toBe( false );
			expect( store.State.menu.visible ).toBe( true );
			expect( store.State.hud.lines ).toEqual( ["a"] );
		},
	);

	it( "its default actions do nothing until a bridge takes over", () => {
		const store = new CSUiStore();
		expect( () => {
			store.Actions.Resume(); store.Actions.SelectScene( "a" );
			store.Actions.Pause(); store.Actions.SetTouchMode( true );
		} ).not.toThrow();
	} );
} );

describe( "the Vue/Quasar UI (Windows XP look)", () => {
	function Mount() {
		const store = new CSUiStore();
		const root = document.createElement( "div" );
		document.body.appendChild( root );
		const app = CreateUi( store, root );

		return { store, root, app };
	}
	const scenes = [
		{ id: "a", name: "Alpha", description: "first" },
		{ id: "b", name: "Beta", description: "second" },
	];
	const buttonByText = (
		root: ParentNode,
		text: string,
	): HTMLButtonElement => [...root.querySelectorAll( "button" )].find(
		( b ) => b.textContent?.trim() === text,
	) as HTMLButtonElement;

	it(
		"the loading screen shows the label and an XP start-up progress bar "
			+ "(value clamped to 0-100)",
		async () => {
			const { store, root, app } = Mount();
			store.ApplyPatch(
				{
					loading: {
						visible: true,
						label: "Starting renderer…",
						fraction: 0.3,
					},
				},
			);
			await settle();
			const overlay = root.querySelector( ".loading-overlay" )!;
			expect( overlay.textContent ).toContain( "Starting renderer…" );
			expect( overlay.textContent ).toContain( "Games Sample" );
			const bar = overlay.querySelector( "[role=progressbar]" )!;
			expect( bar.classList.contains( "xp-progress--boot" ) )
				.toBe( true );
			expect( bar.getAttribute( "aria-valuenow" ) ).toBe( "30" );
			expect(
				( bar.querySelector(
					".xp-progress__fill",
				) as HTMLElement ).style.width,
			).toBe( "30%" );

			store.ApplyPatch(
				{ loading: { visible: true, label: "", fraction: 1.7 } },
			);
			await settle();
			expect( bar.getAttribute( "aria-valuenow" ) ).toBe( "100" );
			store.ApplyPatch(
				{ loading: { visible: true, label: "", fraction: -1 } },
			);
			await settle();
			expect( bar.getAttribute( "aria-valuenow" ) ).toBe( "0" );

			store.ApplyPatch(
				{ loading: { visible: false, label: "", fraction: 1 } },
			);
			// after the fade-out
			await vi.waitFor(
				() => expect( root.querySelector( ".loading-overlay" ) )
					.toBeNull(),
				{ timeout: 2000 },
			);
			app.unmount();
		},
	);

	it(
		"the start menu is an XP window: title bar, Play, the scene list with "
			+ "the current one marked, and a status bar",
		async () => {
			const { store, root, app } = Mount();
			const resume = vi.fn(),
				select = vi.fn();
			store.Actions = {
				Resume: resume,
				SelectScene: select,
				Pause: vi.fn(),
				SetTouchMode: vi.fn(),
			};
			store.ApplyPatch(
				{
					loading: { visible: false, label: "", fraction: 1 },
					menu: {
						visible: true,
						mode: EMenuMode.Start,
						currentSceneId: "b",
						scenes,
					},
				},
			);
			await settle();

			const card = root.querySelector( ".menu-card" )!;
			expect( card.getAttribute( "role" ) ).toBe( "dialog" );
			expect( card.querySelector( ".titlebar" )!.textContent )
				.toContain( "Games Sample" );
			expect( card.textContent ).toContain( "Ready" );
			expect( card.textContent )
				.toContain( "Click Play to take control of the mouse." );
			const items = [...card.querySelectorAll( ".q-item" )];
			expect( items.map( ( i ) => i.textContent ) )
				.toEqual(
					[
						expect.stringContaining( "Alpha" ),
						expect.stringContaining( "Beta" ),
					],
				);
			expect( items[1]!.textContent ).toContain( "current" );
			expect( items[1]!.classList.contains( "scene-row--current" ) )
				.toBe( true );
			expect( items[0]!.textContent ).not.toContain( "current" );
			expect(
				[...card.querySelectorAll( ".statusbar__panel" )].map(
					( p ) => p.textContent,
				),
			).toEqual( ["2 scenes", "Beta"] );

			buttonByText( card, "Play" ).click();
			( items[0] as HTMLElement ).click();
			expect( resume ).toHaveBeenCalledTimes( 1 );
			expect( select ).toHaveBeenCalledWith( "a" );
			app.unmount();
		},
	);

	it( "closing the menu window goes back to the game", async () => {
		const { store, root, app } = Mount();
		const resume = vi.fn();
		store.Actions = {
			Resume: resume,
			SelectScene: vi.fn(),
			Pause: vi.fn(),
			SetTouchMode: vi.fn(),
		};
		store.ApplyPatch(
			{
				loading: { visible: false, label: "", fraction: 1 },
				menu: {
					visible: true,
					mode: EMenuMode.Paused,
					currentSceneId: "a",
					scenes,
				},
			},
		);
		await settle();

		const close = root.querySelector<HTMLButtonElement>(
			".titlebar__close",
		)!;
		expect( close.getAttribute( "aria-label" ) ).toBe( "Close menu" );
		close.click();
		expect( resume ).toHaveBeenCalledTimes( 1 );
		app.unmount();
	} );

	it(
		"the paused menu says Resume; while something loads its buttons and "
			+ "rows are disabled; the status bar copes with one or no current "
			+ "scene",
		async () => {
			const { store, root, app } = Mount();
			store.ApplyPatch( {
				loading: { visible: true, label: "Loading…", fraction: 0.5 },
				menu: {
					visible: true,
					mode: EMenuMode.Paused,
					currentSceneId: null,
					scenes: [scenes[0]!],
				},
			} );
			await settle();
			const card = root.querySelector( ".menu-card" )!;
			expect( card.textContent ).toContain( "Paused" );
			expect( card.textContent ).toContain( "Mouse released." );
			expect( buttonByText( card, "Resume" ).disabled ).toBe( true );
			expect(
				card.querySelector<HTMLButtonElement>(
					".titlebar__close",
				)!.disabled,
			).toBe( true );
			expect(
				card.querySelector( ".q-item" )!.classList
					.contains( "disabled" ),
			).toBe( true );
			expect(
				[...card.querySelectorAll( ".statusbar__panel" )].map(
					( p ) => p.textContent,
				),
			).toEqual( ["1 scene", "No scene loaded"] );
			app.unmount();
		},
	);

	it(
		"the taskbar under the menu shows the window's task and a clock that "
			+ "keeps time, and stops its timer when closed",
		async () => {
			vi.useFakeTimers(
				{ toFake: ["setInterval", "clearInterval", "Date"] },
			);
			vi.setSystemTime( new Date( 2026, 9, 3, 9, 5, 0 ) );
			const clear = vi.spyOn( globalThis, "clearInterval" );

			try {
				const { store, root, app } = Mount();
				store.ApplyPatch(
					{
						loading: { visible: false, label: "", fraction: 1 },
						menu: {
							visible: true,
							mode: EMenuMode.Start,
							currentSceneId: null,
							scenes,
						},
					},
				);
				await nextTick();
				const taskbar = root.querySelector( ".taskbar" )!;
				expect( taskbar.querySelector( ".task-button" )!.textContent )
					.toBe( "Games Sample" );
				expect( taskbar.textContent ).toContain( "174 BPM" );
				expect( taskbar.querySelectorAll( ".equalizer__bar" ) )
					.toHaveLength( 5 );
				expect( taskbar.querySelector( ".clock" )!.textContent )
					.toBe( "09:05" );

				vi.setSystemTime( new Date( 2026, 9, 3, 13, 42, 0 ) );
				vi.advanceTimersByTime( 1000 );
				await nextTick();
				expect( taskbar.querySelector( ".clock" )!.textContent )
					.toBe( "13:42" );

				app.unmount();
				expect( clear ).toHaveBeenCalled();
			} finally {
				vi.useRealTimers();
			}
		},
	);

	it(
		"the HUD is an XP tooltip with lines and green progress bars, only "
			+ "while nothing covers the game",
		async () => {
			const { store, root, app } = Mount();
			store.ApplyPatch( {
				loading: { visible: false, label: "", fraction: 1 },
				hud: {
					visible: true,
					lines: ["Coins: 1 / 9", "Time: 42.0"],
					bars: [{ id: "hp", label: "HP 40/100", value: 0.4 }],
				},
			} );
			await settle();
			expect(
				[...root.querySelectorAll( ".hud-line" )].map(
					( e ) => e.textContent,
				),
			).toEqual( ["Coins: 1 / 9", "Time: 42.0"] );
			expect( root.querySelector( ".hud-bar-label" )?.textContent )
				.toBe( "HP 40/100" );
			const bar = root.querySelector( ".hud [role=progressbar]" )!;
			expect( bar.classList.contains( "xp-progress--luna" ) )
				.toBe( true );
			expect( bar.getAttribute( "aria-label" ) ).toBe( "HP 40/100" );
			expect( bar.getAttribute( "aria-valuenow" ) ).toBe( "40" );

			store.ApplyPatch(
				{ menu: { ...store.State.menu, visible: true } },
			);
			await settle();
			expect( root.querySelector( ".hud" ) ).toBeNull();
			app.unmount();
		},
	);

	it( "an empty HUD draws no box at all", async () => {
		const { store, root, app } = Mount();
		store.ApplyPatch(
			{
				loading: { visible: false, label: "", fraction: 1 },
				hud: { visible: true, lines: [], bars: [] },
			},
		);
		await settle();
		expect( root.querySelector( ".hud" ) ).toBeNull();
		app.unmount();
	} );
} );

describe( "UiBridge", () => {
	function Make() {
		const canvas = document.createElement( "canvas" );
		document.body.appendChild( canvas );
		const ui = new FakeWorker( new URL( "http://x/ui.js" ), {} );
		const store = new CSUiStore();
		const bridge = new CSUiBridge(
			{ UiWorker: ui } as unknown as CSGameWorkers,
			canvas,
			store,
		);
		const fromUi = ( data: unknown ): void => ui.onmessage!( { data } );
		const sent = () => ui.sent.map( ( s ) => s.message );

		return { canvas, ui, store, bridge, fromUi, sent };
	}

	it(
		"the touch scheme: the UI worker is told; Resume doesn't ask for the "
			+ "mouse; Pause and Esc pause",
		() => {
			const { canvas, store, bridge, sent } = Make();
			const lock = vi.fn();
			canvas.requestPointerLock = lock as never;
			store.State.loading.visible = false;
			bridge.SetTouchMode( true );
			expect( sent() )
				.toContainEqual( { type: EUiMsg.SetTouch, enabled: true } );
			bridge.Resume();
			expect( lock ).not.toHaveBeenCalled();
			bridge.Pause();
			// a tablet with a keyboard
			window.dispatchEvent(
				new KeyboardEvent( "keydown", { code: "Escape" } ),
			);
			expect(
				sent()
					.filter(
						( m ) => ( m as { type: EUiMsg; } ).type === EUiMsg.Pause,
					),
			).toHaveLength( 2 );
			bridge.SetTouchMode( false );
			bridge.Resume();
			expect( lock ).toHaveBeenCalledTimes( 1 );
		},
	);

	it(
		"the scene's cursor mode reaches the page's store (it decides what "
			+ "Resume and Esc do there)",
		() => {
			const { store, fromUi } = Make();
			expect( store.State.cursor ).toBe( "locked" );
			fromUi( { type: EUiMsg.State, patch: { cursor: "free" } } );
			expect( store.State.cursor ).toBe( "free" );
			fromUi( { type: EUiMsg.State, patch: { menu: { visible: true } } } );
			// other sections leave it alone
			expect( store.State.cursor ).toBe( "free" );
		},
	);

	it(
		"in a free-cursor scene Resume doesn't ask for the mouse, and Esc "
			+ "while playing tells the UI worker to pause",
		() => {
			const { canvas, store, bridge, sent } = Make();
			const lock = vi.fn();
			canvas.requestPointerLock = lock as never;
			store.State.cursor = "free";
			store.State.loading.visible = false; // booted: playing
			bridge.Resume();
			expect( lock ).not.toHaveBeenCalled();
			expect( sent() ).toContainEqual( { type: EUiMsg.Resume } );
			window.dispatchEvent(
				new KeyboardEvent( "keydown", { code: "Escape" } ),
			);
			expect( sent() ).toContainEqual( { type: EUiMsg.Pause } );
			const count = sent().length;
			// the menu is up: Esc there is the menu's business
			store.State.menu.visible = true;
			window.dispatchEvent(
				new KeyboardEvent( "keydown", { code: "Escape" } ),
			);
			store.State.menu.visible = false;
			// a held mouse: the browser handles Esc itself
			store.State.cursor = "locked";
			window.dispatchEvent(
				new KeyboardEvent( "keydown", { code: "Escape" } ),
			);
			window.dispatchEvent(
				new KeyboardEvent( "keydown", { code: "KeyW" } ),
			);
			expect( sent() ).toHaveLength( count );
		},
	);

	it(
		"connects the main thread's plugin channels to the UI worker, both "
			+ "ways",
		async () => {
			const {
				CSChannelHub,
			} = await import( "../Source/Engine/Core/Channels" );
			const canvas = document.createElement( "canvas" );
			const ui = new FakeWorker( new URL( "http://x/ui.js" ), {} );
			const channels = new CSChannelHub();
			new CSUiBridge(
				{ UiWorker: ui } as unknown as CSGameWorkers,
				canvas,
				new CSUiStore(),
				channels,
			);
			channels.Post( "ui", { op: "event" } );
			await Promise.resolve(); // a batch goes at the end of the run
			const batch = ( ui.sent.map( ( s ) => s.message ) as { type: EUiMsg; batch?: StreamBatch; }[] )
				.find( ( m ) => m.type === EUiMsg.Channel )!.batch!;
			expect( ReadChannelBatch( batch ) ).toEqual( [["ui", { op: "event" }]] );
			const handler = vi.fn();
			channels.On( "ui", handler );
			ui.onmessage!(
				{
					data: {
						type: EUiMsg.Channel,
						batch: ChannelBatch( [["ui", { op: "show" }]] ),
					},
				},
			);
			expect( handler ).toHaveBeenCalledWith( { op: "show" } );
		},
	);

	it(
		"becomes the store's actions: Resume asks for the mouse and tells the "
			+ "UI worker; picking a scene is forwarded",
		() => {
			const { canvas, store, sent } = Make();
			canvas.requestPointerLock = vi.fn(
				() => Promise.resolve(),
			) as never;

			store.Actions.Resume();
			expect( canvas.requestPointerLock ).toHaveBeenCalled();
			expect( sent() ).toContainEqual( { type: EUiMsg.Resume } );

			store.Actions.SelectScene( "coin-hunt" );
			expect( sent() )
				.toContainEqual(
					{ type: EUiMsg.SelectScene, sceneId: "coin-hunt" },
				);
		},
	);

	it( "applies state patches from the UI worker", () => {
		const { store, fromUi } = Make();
		fromUi(
			{
				type: EUiMsg.State,
				patch: { hud: { visible: true, lines: ["x"], bars: [] } },
			},
		);
		expect( store.State.hud.lines ).toEqual( ["x"] );
	} );

	it(
		"requests and releases the pointer lock when the UI worker says so; a "
			+ "refusal (rejected, thrown) is reported back",
		async () => {
			const { canvas, fromUi, sent } = Make();

			canvas.requestPointerLock = vi.fn(
				() => Promise.resolve(),
			) as never;
			fromUi( { type: EUiMsg.RequestPointerLock } );
			expect( canvas.requestPointerLock ).toHaveBeenCalledTimes( 1 );

			// older browsers return nothing
			canvas.requestPointerLock = vi.fn( () => undefined ) as never;
			fromUi( { type: EUiMsg.RequestPointerLock } );

			canvas.requestPointerLock = vi.fn(
				() => Promise.reject(
					new DOMException( "no", "NotAllowedError" ),
				),
			) as never;
			fromUi( { type: EUiMsg.RequestPointerLock } );
			await Promise.resolve();
			await Promise.resolve();
			canvas.requestPointerLock = vi.fn( () => {
				throw new Error( "not allowed" );
			} ) as never;
			fromUi( { type: EUiMsg.RequestPointerLock } );
			expect(
				sent()
					.filter(
						( m ) => ( m as {
							type: EUiMsg;
						} ).type === EUiMsg.PointerLockFailed,
					),
			).toHaveLength( 2 );

			document.exitPointerLock = vi.fn();
			fromUi( { type: EUiMsg.ExitPointerLock } );
			expect( document.exitPointerLock ).toHaveBeenCalled();
		},
	);

	it( "with documents drawing the screens, a toast goes into the page's state for them, gone after four seconds", () => {
		vi.useFakeTimers();
		const { fromUi, store } = Make();
		store.State.documentScreens = true;
		for ( const text of ["one", "two", "three", "four", "five"] ) {
			fromUi( { type: EUiMsg.Toast, message: text } );
		}
		expect( store.State.toasts ).toEqual( ["two", "three", "four", "five"] );
		vi.advanceTimersByTime( 4000 );
		expect( store.State.toasts ).toEqual( [] );
		vi.useRealTimers();
	} );

	it( "shows toasts with Quasar's Notify", () => {
		// Notify.create only exists once the Quasar plugin is installed
		// (CreateUi does that in the real page).
		const notify = Notify as unknown as { create?: unknown; };
		const original = notify.create;
		const create = vi.fn();
		notify.create = create;
		try {
			const { fromUi } = Make();
			fromUi( { type: EUiMsg.Toast, message: "Hello" } );
			expect( create )
				.toHaveBeenCalledWith(
					expect.objectContaining( { message: "Hello" } ),
				);
		} finally {
			notify.create = original;
		}
	} );

	it(
		"reports pointer-lock changes (locked = our canvas) and errors to the "
			+ "UI worker",
		() => {
			const { canvas, sent } = Make();
			LockTo( canvas );
			document.dispatchEvent( new Event( "pointerlockchange" ) );
			LockTo( document.body );
			document.dispatchEvent( new Event( "pointerlockchange" ) );
			document.dispatchEvent( new Event( "pointerlockerror" ) );

			expect( sent() )
				.toEqual(
					expect.arrayContaining(
						[
							{ type: EUiMsg.PointerLock, locked: true },
							{ type: EUiMsg.PointerLock, locked: false },
							{ type: EUiMsg.PointerLockFailed },
						],
					),
				);
		},
	);
} );

describe( "DomInputBridge", () => {
	function Make() {
		const canvas = document.createElement( "canvas" );
		document.body.appendChild( canvas );
		const workers = {
			RenderWorker: new FakeWorker( new URL( "http://x/r.js" ), {} ),
			GameLogicWorker: new FakeWorker( new URL( "http://x/g.js" ), {} ),
			AudioPlayer: { Resume: vi.fn() },
		};
		new CSDomInputBridge( workers as unknown as CSGameWorkers, canvas );
		const inputs = () => workers.GameLogicWorker.sent.map(
			( s ) => ( s.message as { event: unknown; } ).event,
		);

		return { canvas, workers, inputs };
	}

	it(
		"with a free cursor: where it is on the game view, the wheel, leaving "
			+ "the view; wheel and middle button don't scroll the page",
		() => {
			const { canvas, inputs } = Make();
			canvas.getBoundingClientRect = () => ( {
				left: 100,
				top: 50,
				width: 800,
				height: 400,
				right: 900,
				bottom: 450,
				x: 100,
				y: 50,
				toJSON: () => ( {} ),
			} );
			const move = new MouseEvent(
				"pointermove",
				{ clientX: 300, clientY: 150 },
			);
			Object.defineProperties(
				move,
				{ movementX: { value: 2 }, movementY: { value: 1 } },
			);
			canvas.dispatchEvent( move );
			const wheel = new WheelEvent(
				"wheel",
				{ deltaY: 120, cancelable: true },
			);
			canvas.dispatchEvent( wheel );
			const middle = new MouseEvent(
				"pointerdown",
				{ button: 1, cancelable: true },
			);
			canvas.dispatchEvent( middle );
			canvas.dispatchEvent( new MouseEvent( "pointerleave" ) );
			expect( inputs() ).toEqual( [
				{
					kind: EInputEvtType.PointerMove,
					dx: 2,
					dy: 1,
					x: 0.25,
					y: 0.25,
				},
				{ kind: EInputEvtType.Wheel, dy: 120 },
				{ kind: EInputEvtType.PointerDown, button: 1 },
				{ kind: EInputEvtType.PointerLeave },
			] );
			// where the canvas is was kept: a move after it moved still uses
			// the old place, until the page resizes (or scrolls)
			canvas.getBoundingClientRect = () => ( {
				left: 0, top: 0, width: 400, height: 400, right: 400,
				bottom: 400, x: 0, y: 0, toJSON: () => ( {} ),
			} );
			canvas.dispatchEvent( move );
			expect( inputs().at( -1 ) ).toMatchObject( { x: 0.25, y: 0.25 } );
			window.dispatchEvent( new Event( "resize" ) );
			canvas.dispatchEvent( move );
			expect( inputs().at( -1 ) ).toMatchObject( { x: 0.75, y: 0.375 } );
			expect( [wheel.defaultPrevented, middle.defaultPrevented] )
				.toEqual( [true, true] );
		},
	);

	it(
		"reads the first connected gamepad every frame and sends its state "
			+ "when it changes (an unplugged pad releases everything)",
		() => {
			const frames: FrameRequestCallback[] = [];
			vi.stubGlobal(
				"requestAnimationFrame",
				( callback: FrameRequestCallback ) => {
					frames.push( callback ); return frames.length;
				},
			);
			let pads: unknown[] = [
				null,
				{
					connected: true,
					buttons: [{ value: 1 }, { value: 0.333 }],
					axes: [0.123, -1],
				},
			];
			Object.defineProperty(
				navigator,
				"getGamepads",
				{ configurable: true, value: () => pads },
			);
			const { inputs } = Make();
			const tick = () => frames.shift()!( 0 );
			tick();
			tick(); // the same state: nothing new
			pads = [{ connected: false, buttons: [], axes: [] }];
			tick();
			tick();
			expect( inputs() ).toEqual( [
				{
					kind: EInputEvtType.Gamepad,
					buttons: [1, 0.33],
					axes: [0.12, -1],
				},
				{ kind: EInputEvtType.Gamepad, buttons: [], axes: [] },
			] );
			expect( frames ).toHaveLength( 1 ); // still polling
			Object.defineProperty(
				navigator,
				"getGamepads",
				{ configurable: true, value: undefined },
			);
			tick(); // a browser without the Gamepad API: nothing, and no error
			expect( inputs() ).toHaveLength( 2 );
		},
	);

	it( "forgets where the canvas is when the canvas itself resizes", () => {
		let resized: ( () => void ) | null = null;
		const observed: Element[] = [];

		vi.stubGlobal( "ResizeObserver", class {
			public constructor( callback: () => void ) {
				resized = callback;
			}

			public observe( element: Element ): void {
				observed.push( element );
			}
		} );
		const { canvas, inputs } = Make();
		let rect = { left: 0, top: 0, width: 100, height: 100 };

		canvas.getBoundingClientRect = () => rect as DOMRect;
		const move = new MouseEvent(
			"pointermove",
			{ clientX: 50, clientY: 50 },
		);

		canvas.dispatchEvent( move );
		rect = { left: 0, top: 0, width: 200, height: 200 };
		resized!();
		canvas.dispatchEvent( move );
		expect( observed ).toEqual( [ canvas ] );
		expect( inputs().map( ( e ) => ( e as { x: number; } ).x ) )
			.toEqual( [ 0.5, 0.25 ] );
		vi.unstubAllGlobals();
	} );

	it( "forwards key presses (not auto-repeats) and releases", () => {
		const { inputs } = Make();
		window.dispatchEvent(
			new KeyboardEvent( "keydown", { code: "KeyW" } ),
		);
		window.dispatchEvent(
			new KeyboardEvent( "keydown", { code: "KeyW", repeat: true } ),
		);
		window.dispatchEvent( new KeyboardEvent( "keyup", { code: "KeyW" } ) );
		expect( inputs() )
			.toEqual(
				[
					{ kind: EInputEvtType.KeyDown, code: "KeyW" },
					{ kind: EInputEvtType.KeyUp, code: "KeyW" },
				],
			);
	} );

	it(
		"keeps keys from the page (Space scrolling, ...) only while the game "
			+ "has the mouse",
		() => {
			const { canvas } = Make();
			const free = new KeyboardEvent(
				"keydown",
				{ code: "Space", cancelable: true },
			);
			window.dispatchEvent( free );
			expect( free.defaultPrevented ).toBe( false );

			LockTo( canvas );
			const down = new KeyboardEvent(
				"keydown",
				{ code: "Space", cancelable: true },
			);
			const up = new KeyboardEvent(
				"keyup",
				{ code: "Space", cancelable: true },
			);
			window.dispatchEvent( down );
			window.dispatchEvent( up );
			expect( down.defaultPrevented ).toBe( true );
			expect( up.defaultPrevented ).toBe( true );
		},
	);

	it(
		"releases every key when the window loses focus or the pointer lock "
			+ "changes",
		() => {
			const { inputs } = Make();
			window.dispatchEvent( new Event( "blur" ) );
			document.dispatchEvent( new Event( "pointerlockchange" ) );
			expect( inputs() )
				.toEqual(
					[
						{ kind: EInputEvtType.ReleaseAll },
						{ kind: EInputEvtType.ReleaseAll },
					],
				);
		},
	);

	it(
		"forwards mouse buttons and movement on the canvas, and blocks its "
			+ "context menu",
		() => {
			const { canvas, inputs } = Make();
			canvas.dispatchEvent(
				new MouseEvent( "pointerdown", { button: 0, bubbles: true } ),
			);
			canvas.dispatchEvent(
				new MouseEvent( "pointerup", { button: 2 } ),
			);
			const move = new MouseEvent( "pointermove" );
			Object.defineProperties(
				move,
				{ movementX: { value: 5 }, movementY: { value: -3 } },
			);
			canvas.dispatchEvent( move );
			const menu = new MouseEvent( "contextmenu", { cancelable: true } );
			canvas.dispatchEvent( menu );

			expect( inputs() ).toEqual( [
				{ kind: EInputEvtType.PointerDown, button: 0 },
				{ kind: EInputEvtType.PointerUp, button: 2 },
				{ kind: EInputEvtType.PointerMove, dx: 5, dy: -3 },
			] );
			expect( menu.defaultPrevented ).toBe( true );
		},
	);

	it( "tells the renderer about window resizes", () => {
		const { workers } = Make();
		window.dispatchEvent( new Event( "resize" ) );
		expect( workers.RenderWorker.sent[0]!.message )
			.toMatchObject(
				{
					type: ERenderMsg.Resize,
					width: 0,
					height: 0,
					devicePixelRatio: window.devicePixelRatio,
				},
			);
	} );

	it( "unlocks audio on the first click or key press, once", () => {
		const first = Make();
		window.dispatchEvent( new MouseEvent( "pointerdown" ) );
		window.dispatchEvent(
			new KeyboardEvent( "keydown", { code: "KeyA" } ),
		);
		expect( first.workers.AudioPlayer.Resume ).toHaveBeenCalledTimes( 1 );

		const second = Make();
		window.dispatchEvent(
			new KeyboardEvent( "keydown", { code: "KeyA" } ),
		);
		expect( second.workers.AudioPlayer.Resume ).toHaveBeenCalledTimes( 1 );
	} );
} );

describe( "AudioPlayer", () => {
	function Make() {
		const worker = new FakeWorker( new URL( "http://x/a.js" ), {} );
		const player = new CSAudioPlayer( worker as unknown as Worker );
		const send = ( data: unknown ): void => worker.onmessage!( { data } );

		return { player, context: FakeAudioContext.last, send };
	}

	it( "suspends audio and drops sounds spanning a frame pause", async () => {
		const { player, context, send } = Make();
		const message = {
			action: ESoundAction.PlaySound,
			soundId: "boom",
			sound: { kind: ESoundType.Encoded, data: new ArrayBuffer( 16 ) },
		};

		player.Resume();
		send( message );
		player.SetFramePaused( true );
		send( message );
		player.Resume();
		expect( context.suspend ).toHaveBeenCalledTimes( 1 );
		expect( context.decodeAudioData ).toHaveBeenCalledTimes( 1 );
		expect( context.resumed ).toBe( 1 );
		player.SetFramePaused( false );
		await Promise.resolve();
		expect( context.resumed ).toBe( 2 );
		expect( context.started ).toHaveLength( 0 );
		send( message );
		expect( context.started ).toHaveLength( 1 );
	} );

	it( "keeps audio locked if the game pauses before a gesture", () => {
		const { player, context } = Make();

		player.SetFramePaused( true );
		player.SetFramePaused( false );
		expect( context.resumed ).toBe( 0 );
		player.Resume();
		expect( context.resumed ).toBe( 1 );
	} );

	it( "logs a rejected audio transition and ignores a repeated pause", async () => {
		const log = SilenceConsole();
		const { player, context } = Make();
		context.suspend.mockRejectedValueOnce( new Error( "Playback unavailable" ) );
		player.SetFramePaused( true );
		player.SetFramePaused( true );
		await Promise.resolve();
		expect( context.suspend ).toHaveBeenCalledOnce();
		expect( log.error.mock.calls.flat().map( String )
			.join( " " ) )
			.toContain( "[AudioPlayer] failed to change playback state" );
	} );

	it(
		"Resume resumes the audio context (browsers start it suspended)",
		() => {
			const { player, context } = Make();
			player.Resume();
			expect( context.resumed ).toBe( 1 );
		},
	);

	it(
		"plays decoded PCM straight away - positioned through a panner, or "
			+ "directly",
		() => {
			const { context, send } = Make();
			const channel = new Float32Array( [0.5, 0.25] );
			send(
				{
					action: ESoundAction.PlaySound,
					soundId: "a",
					sound: {
						kind: ESoundType.Pcm,
						sampleRate: 22050,
						channels: [channel],
					},
					position: [1, 2, 3],
				},
			);
			send(
				{
					action: ESoundAction.PlaySound,
					soundId: "a",
					sound: {
						kind: ESoundType.Pcm,
						sampleRate: 22050,
						channels: [],
					},
				},
			);

			expect( context.started[0] )
				.toMatchObject(
					{
						via: "panner",
						position: [1, 2, 3],
						buffer: { channels: 1, length: 2, sampleRate: 22050 },
					},
				);
			expect(
				( context.started[0]!.buffer as {
					data: Float32Array[];
				} ).data[0],
			).toBe( channel );
			expect( context.started[1] )
				.toMatchObject( { via: "speakers", buffer: { length: 0 } } );
		},
	);

	it(
		"decodes encoded sounds once and replays the cached buffer",
		async () => {
			const { context, send } = Make();
			send(
				{
					action: ESoundAction.PlaySound,
					soundId: "boom",
					sound: {
						kind: ESoundType.Encoded,
						data: new ArrayBuffer( 16 ),
					},
				},
			);
			await Promise.resolve();
			await Promise.resolve();
			send(
				{
					action: ESoundAction.PlaySound,
					soundId: "boom",
					sound: {
						kind: ESoundType.Encoded,
						data: new ArrayBuffer( 16 ),
					},
				},
			);

			expect( context.decodeAudioData ).toHaveBeenCalledTimes( 1 );
			expect( context.started.map( ( s ) => s.buffer ) )
				.toEqual( [{ decodedFrom: 16 }, { decodedFrom: 16 }] );
		},
	);

	it(
		"logs a sound it cannot decode, and ignores other messages",
		async () => {
			const log = SilenceConsole();
			const { context, send } = Make();
			context.decodeAudioData.mockImplementationOnce(
				() => Promise.reject( new Error( "corrupt" ) ),
			);
			send(
				{
					action: ESoundAction.PlaySound,
					soundId: "bad",
					sound: {
						kind: ESoundType.Encoded,
						data: new ArrayBuffer( 4 ),
					},
				},
			);
			send( { action: 99, soundId: "x" } );
			await new Promise( ( resolve ) => setTimeout( resolve, 0 ) );

			expect( String( log.error.mock.calls[0]![0] ) )
				.toContain( "[AudioPlayer] failed to decode \"bad\"" );
			expect( context.started ).toEqual( [] );
		},
	);
} );

describe( "Antialias", () => {
	it( "reads the page's ?aa=: msaa, off, else FXAA (the default)", async () => {
		const { Antialias } = await import( "../Source/Workers/OrchestratorUtils/GameWorkers" );
		expect( [Antialias( "fxaa" ), Antialias( "off" ), Antialias( null ), Antialias( "x" )] )
			.toEqual( ["fxaa", "off", "fxaa", "fxaa"] );
		expect( Antialias( "msaa" ) ).toBe( "msaa" );
	} );
} );

describe( "GameWorkers and Orchestrator", () => {
	function Canvas(): HTMLCanvasElement {
		const canvas = document.createElement( "canvas" );
		( canvas as unknown as {
			transferControlToOffscreen: () => unknown;
		} ).transferControlToOffscreen = () => ( { offscreen: true } );
		document.body.appendChild( canvas );
		return canvas;
	}

	it.each( [false, true] )( "starts deferred gameplay workers (paused: %s)", async ( paused ) => {
		const { CSGameWorkers } = await import( "../Source/Workers/OrchestratorUtils/GameWorkers" );
		const listen = vi.spyOn( FakeWorker.prototype, "addEventListener" );
		const workers = new CSGameWorkers( Canvas(), true, true );
		const demand = new MessageEvent( "message", {
			data: { type: "gameplay-workers-needed", sceneId: "level" },
		} );

		try {
			expect( workers.RenderWorker ).toBeNull();
			expect( workers.AudioWorker ).toBeNull();
			expect( workers.PhysicsWorker ).toBeNull();
			expect( workers.SdfWorker ).toBeNull();
			expect( workers.AudioPlayer ).toBeNull();
			if ( paused ) {
				const ready = workers.FramePause.Pause();

				for ( const [type, listener] of [...listen.mock.calls] ) {
					if ( type === "message" ) {
						listener( new MessageEvent( "message", {
							data: { type: "frame-pause-ready", token: 1 },
						} ) );
					}
				}
				await ready;
			}
			for ( const [type, listener] of [...listen.mock.calls] ) {
				if ( type === "message" ) {
					listener( demand );
					listener( demand );
				}
			}
			expect( workers.RenderWorker ).not.toBeNull();
			expect( workers.AudioWorker ).not.toBeNull();
			expect( workers.PhysicsWorker ).not.toBeNull();
			expect( workers.SdfWorker ).not.toBeNull();
			expect( workers.AudioPlayer ).not.toBeNull();
			expect( FakeAudioContext.last.suspend ).toHaveBeenCalledTimes( paused ? 1 : 0 );
			expect( FakeWorker.created.filter(
				( worker ) => worker.url.pathname.endsWith( "RenderWorker.ts" ),
			) ).toHaveLength( 1 );
		} finally {
			workers.Dispose();
			listen.mockRestore();
		}
	} );

	it( "closes reserved worker ports if gameplay never starts", async () => {
		const { CSGameWorkers } = await import(
			"../Source/Workers/OrchestratorUtils/GameWorkers",
		);
		const channels: MessageChannel[] = [];
		const OriginalChannel = MessageChannel;
		const search = location.search;
		vi.stubGlobal( "MessageChannel", class extends OriginalChannel {
			public constructor() {
				super();
				channels.push( this );
				vi.spyOn( this.port2, "close" );
			}
		} );
		history.replaceState( null, "", "/?physicsSnapshots=apply" );
		try {
			const workers = new CSGameWorkers( Canvas(), true, true );
			expect( workers.RenderWorker ).toBeNull();
			expect( workers.PhysicsWorker ).toBeNull();
			workers.Dispose();
			expect( channels ).toHaveLength( 8 );
			const uiTransfer = ( workers.UiWorker as unknown as FakeWorker ).sent[0]!.transfer;

			for ( const { port2 } of channels.filter( ( channel ) => !uiTransfer?.includes( channel.port2 ) ) ) {
				expect( port2.close ).toHaveBeenCalled();
			}
		} finally {
			vi.stubGlobal( "MessageChannel", OriginalChannel );
			history.replaceState( null, "", "/" + search );
		}
	} );

	it( "starts deferred rendering when optional gameplay modules are absent", async () => {
		const parts = ["PhysicsPage", "SdfWorker", "AudioPage"];

		for ( const part of parts ) {
			vi.doMock( "virtual:cse/part/" + part, () => ( { Part: null } ) );
		}
		const listen = vi.spyOn( FakeWorker.prototype, "addEventListener" );

		try {
			const { CSGameWorkers } = await import(
				"../Source/Workers/OrchestratorUtils/GameWorkers",
			);
			const workers = new CSGameWorkers( Canvas(), true, true );

			try {
				const listeners = [...listen.mock.calls];

				for ( const [type, listener] of listeners ) {
					if ( type !== "message" ) {
						continue;
					}
					listener( new MessageEvent( "message", { data: {} } ) );
				}
				expect( workers.RenderWorker ).toBeNull();
				for ( const [type, listener] of listeners ) {
					if ( type !== "message" ) {
						continue;
					}
					listener( new MessageEvent( "message", {
						data: { type: "gameplay-workers-needed", sceneId: "level" },
					} ) );
				}
				expect( workers.RenderWorker ).not.toBeNull();
				expect( workers.PhysicsWorker ).toBeNull();
				expect( workers.SdfWorker ).toBeNull();
				expect( workers.AudioWorker ).toBeNull();
			} finally {
				workers.Dispose();
			}
		} finally {
			listen.mockRestore();
			for ( const part of parts ) {
				vi.doUnmock( "virtual:cse/part/" + part );
			}
		}
	} );

	it( "uses project graphics defaults and explicit query overrides for the shared render initialization", async () => {
		const { Graphics } = await import( "virtual:cse/project" );
		const { CSGameWorkers } = await import( "../Source/Workers/OrchestratorUtils/GameWorkers" );
		const before = { ...Graphics };

		try {
			Object.assign( Graphics, { Antialias: "off", Shadows: false, SdfOcclusion: false } );
			const workers = new CSGameWorkers( Canvas(), true );
			expect( ( workers.RenderWorker as unknown as FakeWorker ).sent[0]!.message )
				.toMatchObject( { antialias: "off", shadows: false, sdfOcclusion: false } );
			workers.Dispose();
			history.replaceState( null, "", "/?aa=fxaa&shadows=on&sdfao=on" );
			const overridden = new CSGameWorkers( Canvas(), true );
			expect( ( overridden.RenderWorker as unknown as FakeWorker ).sent[0]!.message )
				.toMatchObject( { antialias: "fxaa", shadows: true, sdfOcclusion: true } );
			overridden.Dispose();
		} finally {
			Object.assign( Graphics, before ); history.replaceState( null, "", "/" );
		}
	} );

	it(
		"starts the six workers as ES modules and connects them with message "
			+ "channels",
		async () => {
			const {
				CSGameWorkers,
			} = await import( "../Source/Workers/OrchestratorUtils/GameWorkers" );
			const workers = new CSGameWorkers( Canvas(), true );

			expect(
				FakeWorker.created.map(
					( w ) => w.url.pathname.split( "/" ).pop(),
				),
			)
				.toEqual(
					[
						"RenderWorker.ts",
						"PhysicsWorker.ts",
						"GameLogicWorker.ts",
						"AudioWorker.ts",
						"UiWorker.ts",
						"SdfWorker.ts",
					],
				);
			expect(
				FakeWorker.created.every(
					( w ) => w.options.type === "module",
				),
			).toBe( true );

			const init = ( worker: Worker ) => (
				( worker as unknown as FakeWorker ).sent[0]!
			);
			const render = init( workers.RenderWorker! ),
				physics = init( workers.PhysicsWorker! ),
				logic = init( workers.GameLogicWorker ),
				audio = init( workers.AudioWorker! ),
				ui = init( workers.UiWorker ),
				sdf = init( workers.SdfWorker! );
			expect( render.message )
				.toMatchObject(
					{
						type: ERenderMsg.Init,
						canvas: { offscreen: true },
						devMode: true,
						// no ?uncapped: the display's frame rate
						uncapped: false,
						antialias: "fxaa",
					},
				);
			expect( physics.message )
				.toMatchObject(
					{
						type: EPhysicsMsg.Init,
						settings: { gravity: [0, -20, 0] },
					},
				);
			expect(
				( physics.message as {
					fixedTimestepMs: number;
				} ).fixedTimestepMs,
			).toBeGreaterThan( 0 );

			// Each GameLogic port is the other end of the channel handed to
			// that worker.
			const logicInit = logic.message as Record<string, MessagePort>;
			expect( logic.transfer ).toHaveLength( 5 );
			expect( render.transfer )
				.toEqual(
					[
						{ offscreen: true },
						( render.message as {
							gameLogicPort: unknown;
						} ).gameLogicPort,
						( render.message as { sdfPort: unknown; } ).sdfPort,
					],
				);
			// the SDF worker: its own ports to GameLogic, Render and Physics
			const sdfInit = sdf.message as Record<string, unknown>;

			expect( sdfInit["type"] ).toBe( ESdfMsg.Init );
			expect( sdf.transfer ).toEqual( [
				sdfInit["gameLogicPort"],
				sdfInit["renderPort"],
				sdfInit["physicsPort"],
			] );
			expect( sdfInit["baseUrl"] )
				.toBe( new URL( ".", document.baseURI ).href );
			expect( physics.transfer ).toEqual( [
				( physics.message as { gameLogicPort: unknown; } ).gameLogicPort,
				( physics.message as { sdfPort: unknown; } ).sdfPort,
			] );
			expect( audio.transfer )
				.toEqual(
					[
						( audio.message as {
							gameLogicPort: unknown;
						} ).gameLogicPort,
					],
				);
			expect( ui.transfer )
				.toEqual(
					[
						( ui.message as {
							gameLogicPort: unknown;
						} ).gameLogicPort,
					],
				);
			expect(
				new Set(
					[
						logicInit["renderPort"],
						logicInit["physicsPort"],
						logicInit["audioPort"],
						logicInit["uiPort"],
						logicInit["sdfPort"],
					],
				).size,
			).toBe( 5 );
			// where the game's files (data/*.csedata) are
			expect( logicInit["baseUrl"] )
				.toBe( new URL( ".", document.baseURI ).href );
			// the scene to start in: the page's ?scene= (none here)
			expect( logicInit["startScene"] ).toBeNull();

			// (a fresh module instance: compare by name)
			expect( workers.AudioPlayer!.constructor.name )
				.toBe( "AudioPlayer" );
			workers.Dispose();
			expect( FakeWorker.created.every( ( w ) => w.terminated ) )
				.toBe( true );
		},
	);

	it( "pauses audio only after the game worker acknowledges the pause", async () => {
		const { CSGameWorkers } = await import( "../Source/Workers/OrchestratorUtils/GameWorkers" );
		const listeners = vi.spyOn( FakeWorker.prototype, "addEventListener" );
		const workers = new CSGameWorkers( Canvas(), false );

		try {
			const index = listeners.mock.contexts.indexOf( workers.GameLogicWorker );
			expect( index ).toBeGreaterThanOrEqual( 0 );
			const [type, receive] = listeners.mock.calls[index]!;
			expect( type ).toBe( "message" );
			const audio = FakeAudioContext.last;
			workers.AudioPlayer!.Resume();
			const pause = workers.FramePause.Pause();
			expect( audio.suspend ).not.toHaveBeenCalled();
			const logic = workers.GameLogicWorker as unknown as FakeWorker;
			const { token } = logic.sent.at( -1 )!.message as { token: number; };
			receive( new MessageEvent( "message", { data: { type: "frame-pause-ready", token } } ) );
			await pause;
			expect( audio.suspend ).toHaveBeenCalledOnce();
			workers.FramePause.Resume();
			expect( audio.resumed ).toBe( 2 );
		} finally {
			workers.Dispose();
			listeners.mockRestore();
		}
	} );

	for ( const mode of ["1", "apply"] ) {
		it( `opts into direct physics snapshots in mode ${ mode }`, async () => {
			history.replaceState( {}, "", `/?physicsSnapshots=${ mode }` );
			const { CSGameWorkers } = await import( "../Source/Workers/OrchestratorUtils/GameWorkers" );
			const workers = new CSGameWorkers( Canvas(), false );
			const render = ( workers.RenderWorker as unknown as FakeWorker ).sent[0]!;
			const physics = ( workers.PhysicsWorker as unknown as FakeWorker ).sent[0]!;
			const renderInit = render.message as { physicsPort: MessagePort; };
			const physicsInit = physics.message as { renderPort: MessagePort; renderCopiesBuffers: boolean; };

			try {
				if ( mode === "apply" ) {
					expect( render.message ).toHaveProperty( "applyPhysicsPoses", true );
				} else {
					expect( render.message ).not.toHaveProperty( "applyPhysicsPoses" );
				}
				expect( renderInit.physicsPort instanceof MessagePort ).toBe( true );
				expect( physicsInit.renderPort instanceof MessagePort ).toBe( true );
				expect( physicsInit.renderCopiesBuffers ).toBe( false );
				expect( render.transfer!.some( ( item ) => item === renderInit.physicsPort ) ).toBe( true );
				expect( physics.transfer!.some( ( item ) => item === physicsInit.renderPort ) ).toBe( true );
			} finally {
				workers.Dispose();
				history.replaceState( null, "", "/" );
			}
		} );
	}

	it( "start no SDF worker in a build without the Sdf module: nobody gets an SDF port", async () => {
		vi.doMock( "virtual:cse/part/SdfWorker", () => ( { Part: null } ) );
		const { CSGameWorkers } = await import( "../Source/Workers/OrchestratorUtils/GameWorkers" );
		const workers = new CSGameWorkers( Canvas(), false );
		const init = ( worker: Worker ) => ( worker as unknown as FakeWorker ).sent[0]!;

		expect( workers.SdfWorker ).toBeNull();
		expect( FakeWorker.created.map( ( w ) => w.url.pathname.split( "/" ).pop() ) ).not.toContain( "SdfWorker.ts" );
		for ( const worker of [ workers.RenderWorker!, workers.PhysicsWorker!, workers.GameLogicWorker ] ) {
			expect( init( worker ).message ).not.toHaveProperty( "sdfPort" );
		}
		expect( init( workers.GameLogicWorker ).transfer ).toHaveLength( 4 );
		expect( init( workers.RenderWorker! ).transfer ).toHaveLength( 2 );
		expect( init( workers.PhysicsWorker! ).transfer ).toHaveLength( 1 );
		workers.Dispose();
		vi.doUnmock( "virtual:cse/part/SdfWorker" );
	} );

	it( "tell the render worker the backend the page asks for (?gpu=...)", async () => {
		const { CSGameWorkers } = await import( "../Source/Workers/OrchestratorUtils/GameWorkers" );
		const init = ( workers: { RenderWorker: Worker | null; } ) => ( workers.RenderWorker as unknown as FakeWorker ).sent[0]!.message;

		const browserMessage = init( new CSGameWorkers( Canvas(), false ) );
		expect( browserMessage ).toMatchObject( { gpu: null, gl1Bare: false } );
		expect( browserMessage ).not.toHaveProperty( "requireWebGpu" );
		history.replaceState( null, "", "/?gpu=webgl2&gl1ext=none" );
		try {
			expect( init( new CSGameWorkers( Canvas(), false ) ) ).toMatchObject( { gpu: "webgl2", gl1Bare: true } );
		} finally {
			history.replaceState( null, "", "/" );
		}
		const desktopWindow = window as Window & { cseDesktop?: object; };
		desktopWindow.cseDesktop = {};
		history.replaceState( null, "", "/?gpu=webgl2" );
		try {
			const workers = new CSGameWorkers( Canvas(), false );
			expect( init( workers ) ).toMatchObject( { gpu: "webgl2", requireWebGpu: true } );
			workers.Dispose();
		} finally {
			delete desktopWindow.cseDesktop;
			history.replaceState( null, "", "/" );
		}
	} );

	it( "passes ?uncapped to the render worker", async () => {
		const { CSGameWorkers } = await import( "../Source/Workers/OrchestratorUtils/GameWorkers" );
		history.replaceState( null, "", "/?uncapped" );
		try {
			const workers = new CSGameWorkers( Canvas(), false );
			const init = ( workers.RenderWorker as unknown as FakeWorker ).sent[0]!.message;
			expect( init ).toMatchObject( { uncapped: true } );
			expect( init ).not.toHaveProperty( "uncappedPacing" );
			workers.Dispose();
		} finally {
			history.replaceState( null, "", "/" );
		}
	} );

	it( "start no physics worker in a build without the Physics module", async () => {
		vi.doMock( "virtual:cse/part/PhysicsPage", () => ( { Part: null } ) );
		vi.doMock( "virtual:cse/part/SdfWorker", () => ( { Part: null } ) );
		const { CSGameWorkers } = await import( "../Source/Workers/OrchestratorUtils/GameWorkers" );
		const workers = new CSGameWorkers( Canvas(), false );
		const logic = ( workers.GameLogicWorker as unknown as FakeWorker ).sent[0]!;

		expect( workers.PhysicsWorker ).toBeNull();
		expect( FakeWorker.created.map( ( w ) => w.url.pathname.split( "/" ).pop() ) ).not.toContain( "PhysicsWorker.ts" );
		expect( logic.message ).not.toHaveProperty( "physicsPort" );
		expect( logic.transfer ).toHaveLength( 3 );
		workers.Dispose();
		vi.doUnmock( "virtual:cse/part/PhysicsPage" );
		vi.doUnmock( "virtual:cse/part/SdfWorker" );
	} );

	it( "start no audio worker in a build without the Audio module: no player, and a click unlocks nothing", async () => {
		vi.doMock( "virtual:cse/part/AudioPage", () => ( { Part: null } ) );
		const { CSGameWorkers } = await import( "../Source/Workers/OrchestratorUtils/GameWorkers" );
		const { CSDomInputBridge } = await import( "../Source/Workers/OrchestratorUtils/DomInputBridge" );
		const canvas = Canvas();
		const workers = new CSGameWorkers( canvas, false );
		const logic = ( workers.GameLogicWorker as unknown as FakeWorker ).sent[0]!;

		expect( [ workers.AudioWorker, workers.AudioPlayer ] ).toEqual( [ null, null ] );
		expect( FakeWorker.created.map( ( w ) => w.url.pathname.split( "/" ).pop() ) ).not.toContain( "AudioWorker.ts" );
		expect( logic.message ).not.toHaveProperty( "audioPort" );
		expect( logic.transfer ).toHaveLength( 4 );
		new CSDomInputBridge( workers, canvas );
		expect( () => window.dispatchEvent( new Event( "pointerdown" ) ) ).not.toThrow();
		workers.Dispose();
		vi.doUnmock( "virtual:cse/part/AudioPage" );
	} );

	it(
		"the Orchestrator puts the workers and both bridges together, and "
			+ "Dispose stops the workers",
		async () => {
			const {
				CSGameOrchestrator,
			} = await import( "../Source/Workers/Orchestrator" );
			const store = new CSUiStore();
			const orchestrator = new CSGameOrchestrator( Canvas(), false, store );
			expect( FakeWorker.created ).toHaveLength( 6 );
			expect( store.Actions.constructor.name ).toBe( "UiBridge" );
			expect( orchestrator.Console ).toBeNull();
			// a dev build: the developer console, linked to every worker; it lets go of held keys
			const { CSChannelHub } = await import( "../Source/Engine/Core/Channels" );
			const dev = new CSGameOrchestrator( Canvas(), true, new CSUiStore(), new CSChannelHub(), true );

			expect( ( await dev.Console! ).Hub.Threads ).toBe( 7 );
			const game = FakeWorker.created.filter( ( w ) => w.url.pathname.endsWith( "GameLogicWorker.ts" ) ).at( -1 )!;

			window.dispatchEvent( new KeyboardEvent( "keydown", { code: "Backquote" } ) );
			expect( ( game.sent.at( -1 )!.message as { event: { kind: unknown; }; } ).event.kind ).toBe( EInputEvtType.ReleaseAll );
			dev.Dispose();
			// no engine channels (no plugin): the console without the game's cheats
			const bare = new CSGameOrchestrator( Canvas(), true, new CSUiStore(), undefined, true );

			expect( ( await bare.Console! ).Console.Manager.Complete( "god" ) ).toEqual( [] );
			bare.Dispose();
			// a Prod build (__CSE_CONSOLE__ off): none, whatever is asked
			const flags = globalThis as { __CSE_CONSOLE__?: boolean; };

			flags.__CSE_CONSOLE__ = false;
			const prod = new CSGameOrchestrator( Canvas(), false, new CSUiStore(), undefined, true );

			flags.__CSE_CONSOLE__ = true;
			expect( prod.Console ).toBeNull();
			prod.Dispose();

			orchestrator.Dispose();
			expect( FakeWorker.created.every( ( w ) => w.terminated ) )
				.toBe( true );
		},
	);

	function ReplyToDrain( worker: FakeWorker, value: unknown ): void {
		worker.postMessage = ( message, transfer ) => {
			worker.sent.push( { message, transfer } );
			const data = message as { type?: unknown; port?: unknown; };

			if ( data.type === "cse-project-log-drain"
				&& data.port instanceof MessagePort ) {
				data.port.postMessage( value );
			}
		};
	}

	it(
		"drains every live worker and the page, and skips workers not started",
		async () => {
			const { CSGameWorkers } = await import(
				"../Source/Workers/OrchestratorUtils/GameWorkers",
			);
			const { CSLogger } = await import( "../Source/Logging/Logger" );
			const page = vi.spyOn( CSLogger, "DrainProjectLog" )
				.mockResolvedValue( true );
			const workers = new CSGameWorkers( Canvas(), true, true );

			try {
				expect( workers.RenderWorker ).toBeNull();
				expect( workers.PhysicsWorker ).toBeNull();
				for ( const worker of FakeWorker.created ) {
					ReplyToDrain( worker, true );
				}
				expect( await workers.DrainProjectLogs() ).toBe( true );
				expect( page ).toHaveBeenCalledOnce();
				const drains = FakeWorker.created.flatMap( ( worker ) => worker.sent
					.filter( ( sent ) => ( sent.message as { type?: unknown; } )
						.type === "cse-project-log-drain" ) );

				expect( drains ).toHaveLength( 2 );
				expect( drains.every( ( sent ) => sent.transfer?.[0]
					instanceof MessagePort
					&& sent.transfer[0]
						=== ( sent.message as { port?: unknown; } ).port ) )
					.toBe( true );
			} finally {
				workers.Dispose();
			}
		},
	);

	it(
		"fails the page drain when any worker or the page drain fails",
		async () => {
			const { CSGameWorkers } = await import(
				"../Source/Workers/OrchestratorUtils/GameWorkers",
			);
			const { CSLogger } = await import( "../Source/Logging/Logger" );
			const workers = new CSGameWorkers( Canvas(), true, true );

			try {
				vi.spyOn( CSLogger, "DrainProjectLog" )
					.mockResolvedValue( false );
				for ( const worker of FakeWorker.created ) {
					ReplyToDrain( worker, true );
				}
				expect( await workers.DrainProjectLogs() ).toBe( false );

				vi.mocked( CSLogger.DrainProjectLog )
					.mockResolvedValue( true );
				ReplyToDrain(
					workers.GameLogicWorker as unknown as FakeWorker,
					false,
				);
				ReplyToDrain(
					workers.UiWorker as unknown as FakeWorker,
					1,
				);
				expect( await workers.DrainProjectLogs() ).toBe( false );
			} finally {
				workers.Dispose();
			}
		},
	);

	it(
		"fails a worker drain when its post throws or the port reports an error",
		async () => {
			const { CSGameWorkers } = await import(
				"../Source/Workers/OrchestratorUtils/GameWorkers",
			);
			const RealChannel = globalThis.MessageChannel;
			const opened: MessageChannel[] = [];

			vi.spyOn( globalThis, "MessageChannel" ).mockImplementation(
				function MockChannel() {
					const channel = new RealChannel();

					opened.push( channel );
					return channel;
				} as unknown as typeof MessageChannel,
			);
			const workers = new CSGameWorkers( Canvas(), true, true );

			try {
				( workers.GameLogicWorker as unknown as FakeWorker )
					.postMessage = () => {
						throw new Error( "detached" );
					};
				ReplyToDrain(
					workers.UiWorker as unknown as FakeWorker,
					true,
				);
				expect( await workers.DrainProjectLogs() ).toBe( false );

				for ( const worker of FakeWorker.created ) {
					ReplyToDrain( worker, true );
				}
				opened.length = 0;
				const drain = workers.DrainProjectLogs();

				expect( opened ).toHaveLength( 2 );
				opened[0]?.port1.onmessageerror?.(
					new MessageEvent( "messageerror" ),
				);
				expect( await drain ).toBe( false );
			} finally {
				workers.Dispose();
			}
		},
	);

	it( "fails a worker drain that nobody answers", async () => {
		const { CSGameWorkers } = await import(
			"../Source/Workers/OrchestratorUtils/GameWorkers",
		);
		const workers = new CSGameWorkers( Canvas(), true, true );

		vi.useFakeTimers();
		try {
			const drain = workers.DrainProjectLogs();

			await vi.advanceTimersByTimeAsync( 2000 );
			expect( await drain ).toBe( false );
		} finally {
			vi.useRealTimers();
			workers.Dispose();
		}
	} );

	it(
		"does not ask the desktop physics process to drain the page log",
		async () => {
			const page = window as Window & {
				cseDesktop?: { NativePhysics?: boolean; };
			};

			page.cseDesktop = { NativePhysics: true };
			const { CSGameWorkers } = await import(
				"../Source/Workers/OrchestratorUtils/GameWorkers",
			);
			const workers = new CSGameWorkers( Canvas(), false );
			const seen: unknown[] = [];
			const hear = ( event: MessageEvent ): void => {
				seen.push( event.data );
			};

			window.addEventListener( "message", hear );
			try {
				expect( workers.PhysicsRemote ).toBe( true );
				expect( workers.PhysicsWorker ).not.toBeNull();
				for ( const worker of FakeWorker.created ) {
					ReplyToDrain( worker, true );
				}
				expect( await workers.DrainProjectLogs() ).toBe( true );
				expect( seen.filter( ( data ) => ( data as {
					cseDesktopPhysics?: { message?: { type?: unknown; }; };
				} ).cseDesktopPhysics?.message?.type
					=== "cse-project-log-drain" ) ).toEqual( [] );
				const drains = FakeWorker.created.flatMap( ( worker ) => worker
					.sent.filter( ( sent ) => ( sent.message as {
						type?: unknown;
					} ).type === "cse-project-log-drain" ) );

				expect( drains ).toHaveLength( FakeWorker.created.length );
				expect( drains.length ).toBeGreaterThan( 0 );
			} finally {
				window.removeEventListener( "message", hear );
				delete page.cseDesktop;
				workers.Dispose();
			}
		},
	);

	describe( "Orchestrator request ownership", () => {
		async function Start() {
			const { CSGameOrchestrator } = await import( "../Source/Workers/Orchestrator" );
			const orchestrator = new CSGameOrchestrator( Canvas(), false, new CSUiStore() );
			const worker = FakeWorker.created.find( item => item.url.pathname.endsWith( "GameLogicWorker.ts" ) )!;
			onTestFinished( () => orchestrator.Dispose() );

			return { orchestrator, worker };
		}

		function Reply( worker: FakeWorker, type: EGameLogicMsg ): MessagePort {
			const request = worker.sent.at( -1 )!;
			expect( request.message ).toMatchObject( { type } );
			const { reply } = request.message as { reply: MessagePort; };
			expect( request.transfer ).toEqual( [reply] );

			return reply;
		}

		it( "delegates pause and cancels it when frames resume", async () => {
			const { orchestrator, worker } = await Start();
			const pending = orchestrator.PauseFrames();
			const cancelled = expect( pending ).rejects.toThrow( "The pause was cancelled" );
			expect( worker.sent.at( -1 )?.message ).toMatchObject( {
				type: EGameLogicMsg.AwaitPhysicsPause,
			} );
			orchestrator.ResumeFrames();
			await cancelled;
			expect( worker.sent.at( -1 )?.message ).toMatchObject( {
				type: EGameLogicMsg.SetFrameUpdatesPaused, paused: false,
			} );
		} );

		it( "closes request ports on unreadable replies and failed sends", async () => {
			const { orchestrator, worker } = await Start();
			const Channel = MessageChannel;
			const channels: MessageChannel[] = [];
			vi.stubGlobal( "MessageChannel", class extends Channel {
				public constructor() {
					super();
					channels.push( this );
				}
			} );
			onTestFinished( () => {
				for ( const channel of channels ) {
					channel.port1.close();
					channel.port2.close();
				}
			} );
			const unreadable = new MessageEvent( "messageerror" );
			const capture = orchestrator.CaptureAuthoredPoses();
			channels[0]!.port1.onmessageerror!( unreadable );
			await expect( capture ).resolves.toBeNull();
			const exit = orchestrator.Shutdown();
			channels[1]!.port1.onmessageerror!( unreadable );
			await expect( exit ).rejects.toThrow( "Invalid game exit reply" );

			const send = vi.spyOn( worker, "postMessage" ).mockImplementation( () => {
				throw new Error( "Worker unavailable" );
			} );

			try {
				await expect( orchestrator.CaptureAuthoredPoses() ).resolves.toBeNull();
				await expect( orchestrator.Shutdown() ).rejects.toThrow( "Worker unavailable" );
				expect( worker.terminated ).toBe( false );
			} finally {
				send.mockRestore();
			}
		} );

		it( "shares shutdown preparation and retries a rejected attempt", async () => {
			const { orchestrator, worker } = await Start();
			const first = orchestrator.Shutdown();
			expect( orchestrator.Shutdown() ).toBe( first );
			const reply = Reply( worker, EGameLogicMsg.PrepareForExit );
			reply.postMessage( "Could not flush settings" );
			reply.close();
			await expect( first ).rejects.toThrow( "Could not flush settings" );
			expect( worker.terminated ).toBe( false );

			const retry = orchestrator.Shutdown();
			const ready = Reply( worker, EGameLogicMsg.PrepareForExit );
			expect( worker.terminated ).toBe( false );
			ready.postMessage( null );
			ready.close();
			await expect( retry ).resolves.toBeUndefined();
			expect( FakeWorker.created.every( item => item.terminated ) ).toBe( true );
		} );

		it( "returns the authored pose snapshot and releases both request channels on timeout", async () => {
			const { orchestrator, worker } = await Start();
			const pending = orchestrator.CaptureAuthoredPoses();
			const reply = Reply( worker, EGameLogicMsg.CaptureAuthoredPoses );
			const poses = { sceneId: "hall", entities: [] };
			reply.postMessage( poses );
			reply.close();
			await expect( pending ).resolves.toEqual( poses );

			vi.useFakeTimers();
			try {
				const capture = orchestrator.CaptureAuthoredPoses();
				const captureReply = Reply( worker, EGameLogicMsg.CaptureAuthoredPoses );
				const shutdown = orchestrator.Shutdown();
				const exitReply = Reply( worker, EGameLogicMsg.PrepareForExit );
				const failed = expect( shutdown ).rejects.toThrow( "Game exit timed out" );
				await vi.advanceTimersByTimeAsync( 10_000 );
				await expect( capture ).resolves.toBeNull();
				await failed;
				captureReply.close();
				exitReply.close();
				expect( worker.terminated ).toBe( false );
				expect( vi.getTimerCount() ).toBe( 0 );
			} finally {
				vi.useRealTimers();
			}
		} );
	} );
} );

describe( "App.ts (page bootstrap)", () => {
	it(
		"adds the canvas and the UI mount, replaces the boot splash, and "
			+ "starts the orchestrator in dev mode",
		async () => {
			document.body.innerHTML = "<div id=\"boot-splash\">Loading…</div>";
			const created: unknown[][] = [];
			const shutdown = vi.fn().mockResolvedValue( undefined );
			const host = window as Window & {
				cseDesktop?: { OnExitRequested: ( callback: () => Promise<void> ) => void; };
			};
			const previous = Object.getOwnPropertyDescriptor( host, "cseDesktop" );
			const register = vi.fn<( callback: () => Promise<void> ) => void>();
			Object.defineProperty( host, "cseDesktop", {
				configurable: true, value: { OnExitRequested: register },
			} );
			onTestFinished( () => {
				if ( previous ) {
					Object.defineProperty( host, "cseDesktop", previous );
				}
				else {
					delete host.cseDesktop;
				}
			} );
			vi.doMock(
				"../Source/Workers/Orchestrator",
				() => ( { CSGameOrchestrator: vi.fn( function ( ...args: unknown[] ) {
					created.push( args );
					return { Shutdown: shutdown };
				} ) } ),
			);

			await import( "../Source/App" );
			// After the page's own modules started (the UI host brings the
			// toolkit's Vue components: slow on a busy machine).
			await vi.waitFor(
				() => expect( created ).toHaveLength( 1 ),
				{ timeout: 25_000 },
			);

			const canvas = document.getElementById(
				"gameCanvas",
			) as HTMLCanvasElement;
			expect( canvas.style.width ).toBe( "100%" );
			expect( document.getElementById( "ui" ) ).not.toBeNull();
			expect( document.getElementById( "boot-splash" ) ).toBeNull();
			expect( created[0]![0] ).toBe( canvas );
			expect( created[0]![1] ).toBe( true ); // __DEV__ in tests
			expect( register ).toHaveBeenCalledOnce();
			expect( shutdown ).not.toHaveBeenCalled();
			await register.mock.calls[0]![0]();
			expect( shutdown ).toHaveBeenCalledOnce();
			// The UI plugin draws the loading screen (the engine's
			// EngineLoading document), not the page's own overlay.
			await vi.waitFor(
				() => expect(
					document.querySelector(
						"[data-ui=\"EngineLoading\"] [data-name=\"Status\"]",
					)?.textContent,
				).toBe( "Starting workers…" ),
				{ timeout: 10_000 },
			);
			expect( document.querySelector( ".loading-overlay" ) ).toBeNull();
			// The page is a thread of its own: its ModuleManager runs the
			// engine (and the page's plugin modules).
			const {
				CSModuleManager,
				EModuleThread,
			} = await import( "../Source/Engine/Modules/ModuleManager" );
			const modules = CSModuleManager.Get();
			expect( modules.Thread ).toBe( EModuleThread.Main );
			expect( modules.IsModuleLoaded( "Engine" ) ).toBe( true );
			expect( created[0]![3] )
				.toBe(
					modules.GetModuleChecked<
					{ Channels: unknown; }
						& InstanceType<
							typeof import( "../Source/Engine/Modules/ModuleManager" ).Module
						>
					>( "Engine" ).Channels,
				);
		},
		40_000,
	// The two waits above can take 25s + 10s on a busy machine; leave room for
	// the page bootstrap and the UI host to finish both phases.
	);

	it(
		"asks the browser to keep the storage persistent, and logs the answer "
			+ "(a browser without the API: nothing)",
		async () => {
			const log = SilenceConsole();
			const storageDescriptor = Object.getOwnPropertyDescriptor( navigator, "storage" );
			onTestFinished( () => {
				if ( storageDescriptor ) {
					Object.defineProperty( navigator, "storage", storageDescriptor );
				}
				else {
					Reflect.deleteProperty( navigator, "storage" );
				}
			} );
			const orchestrator = vi.fn();
			vi.doMock(
				"../Source/Workers/Orchestrator",
				() => ( { CSGameOrchestrator: orchestrator } ),
			);
			/**
			 * Starts the page and waits until its bootstrap is done (nothing of
			 * it may run into the next test).
			 */
			const boot = async ( storage: unknown, runs: number ) => {
				Object.defineProperty(
					navigator,
					"storage",
					{ configurable: true, value: storage },
				);
				vi.resetModules();
				await import( "../Source/App" );
				await vi.waitFor(
					() => expect( orchestrator ).toHaveBeenCalledTimes( runs ),
					{ timeout: 10_000 },
				);
			};
			const persist = vi.fn( async () => true );
			await boot( { persist }, 1 );
			await vi.waitFor(
				() => expect(
					log.log.mock.calls.map( ( c ) => String( c[0] ) ),
				)
					.toEqual(
						expect.arrayContaining(
							[
								expect.stringContaining(
									"[App] Persistent storage granted",
								),
							],
						),
					),
			);
			expect( persist ).toHaveBeenCalledTimes( 1 );
			await boot( { persist: async () => false }, 2 );
			await vi.waitFor(
				() => expect(
					log.log.mock.calls.map( ( c ) => String( c[0] ) ),
				)
					.toEqual(
						expect.arrayContaining(
							[
								expect.stringContaining(
									"[App] Persistent storage not granted",
								),
							],
						),
					),
			);
			await boot(
				{ persist: () => Promise.reject( new Error( "no" ) ) },
				3,
			);
			await boot( undefined, 4 ); // a browser without the Storage API
		},
		30_000,
	);

	it(
		"logs the page's modules that failed to start and the plugins it could "
			+ "not enable",
		async () => {
			const log = SilenceConsole();
			const orchestrator = vi.fn();
			vi.doMock(
				"../Source/Workers/Orchestrator",
				() => ( { CSGameOrchestrator: orchestrator } ),
			);
			vi.doMock( "../Source/Project", async ( original ) => {
				const real = await original<
					typeof import( "../Source/Project" )
				>();

				return {
					...real,
					GameProject: {
						...real.GameProject,
						Plugins: [{ Name: "Ghost", Enabled: true }],
						Modules: [
							{
								Name: "PageBroken",
								Type: "Runtime",
								LoadingPhase: "Default",
								Thread: "Main",
								Load: () => Promise.reject(
									new Error( "404" ),
								),
							},
						],
					},
				};
			} );
			await import( "../Source/App" );
			// Diagnostics are emitted before the final dynamic import. Wait for
			// the same bootstrap instance to finish before resetting its mocks.
			await vi.waitFor(
				() => expect( orchestrator ).toHaveBeenCalledOnce(),
				{ timeout: 10_000 },
			);
			await vi.waitFor(
				() => expect(
					log.error.mock.calls.map( ( c ) => String( c[0] ) ),
				)
					.toEqual( expect.arrayContaining( [
						expect.stringContaining(
							"[App] The project enables \"Ghost\", which is not "
								+ "installed",
						),
						expect.stringContaining(
							"[App] Module \"PageBroken\" failed to load: Its "
								+ "code could "
					+ "not be loaded: 404",
						),
					] ) ),
			);
		},
	);

	it(
		"when the workers cannot start, the loading screen says so",
		async () => {
			const log = SilenceConsole();
			vi.doMock(
				"../Source/Workers/Orchestrator",
				() => ( { CSGameOrchestrator: vi.fn( function () {
					throw new Error( "no Worker support" );
				} ) } ),
			);

			await import( "../Source/App" );
			await vi.waitFor(
				() => expect(
					document.querySelector(
						"[data-ui=\"EngineLoading\"] [data-name=\"Status\"]",
					)?.textContent,
				).toBe( "Failed to start. Please refresh." ),
				{ timeout: 10_000 },
			);
			expect( String( log.error.mock.calls[0]![0] ) )
				.toContain( "no Worker support" );
		},
	);
} );

it( "keeps legacy audio and UI constructor exports", () => {
	expect( AudioApi.AudioPlayer ).toBe( AudioApi.CSAudioPlayer );
	expect( UiBridgeApi.UiBridge ).toBe( UiBridgeApi.CSUiBridge );
} );

it( "keeps legacy audio bank and UI state constructor exports", () => {
	expect( AudioBankApi.AudioBank ).toBe( AudioBankApi.CSAudioBank );
	expect( UiStoreApi.UiStore ).toBe( UiStoreApi.CSUiStore );
	expect( UiControllerApi.UiController ).toBe( UiControllerApi.CSUiController );
} );
