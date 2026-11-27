// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import { EGameLogicMsg, EInputEvtType, ERenderMsg } from "../Common/CommonEnums";
import type {
	FInputEvent,
	FMainToGameLogicMessage,
} from "../Protocol/GameLogicProtocol";
import type { FMainToRenderMessage } from "../Protocol/RenderProtocol";
import type { CSGameWorkers } from "./GameWorkers";

/**
 * Main-thread DOM listeners (resize, keyboard, pointer, the audio-unlock
 * gesture), forwarded to the workers.
 */
export class CSDomInputBridge {
	private readonly _workers: CSGameWorkers;

	private readonly _canvas: HTMLCanvasElement;

	/**
	 * Where the canvas is on the page, kept: asked on every pointer move it
	 * made the browser lay the page out again whenever the UI over it had
	 * changed (a hitch). Forgotten when the page resizes or scrolls, or the
	 * canvas does.
	 */
	private _rect: DOMRect | null = null;

	public constructor( workers: CSGameWorkers, canvas: HTMLCanvasElement ) {
		this._workers = workers;
		this._canvas = canvas;

		const forget = (): void => {
			this._rect = null;
		};

		window.addEventListener( "resize", forget );
		window.addEventListener( "scroll", forget, true );
		if ( typeof ResizeObserver !== "undefined" ) {
			new ResizeObserver( forget ).observe( canvas );
		}

		this.WireResizeInternal();
		this.WireKeyboardInternal();
		this.WirePointerInternal();
		this.WireGamepadInternal();
		this.WireAudioUnlockInternal();
	}

	private WireResizeInternal(): void {
		window.addEventListener( "resize", () => {
			const message: FMainToRenderMessage = {
				type: ERenderMsg.Resize,
				width: this._canvas.clientWidth,
				height: this._canvas.clientHeight,
				devicePixelRatio: window.devicePixelRatio,
			};
			this._workers.RenderWorker?.postMessage( message );
		} );
	}

	private WireKeyboardInternal(): void {
		// While the pointer is locked the page belongs to the game: swallow
		// keys the browser would act on (Space scrolls, Tab moves focus, ...).
		// Escape is never delivered while locked - the browser eats it to
		// release the lock.
		window.addEventListener( "keydown", ( event ) => {
			if ( event.repeat ) {
				return;
			}
			if ( this.IsLocked ) {
				event.preventDefault();
			}
			this.SendInputInternal( { kind: EInputEvtType.KeyDown, code: event.code } );
		} );

		window.addEventListener( "keyup", ( event ) => {
			if ( this.IsLocked ) {
				event.preventDefault();
			}
			this.SendInputInternal( { kind: EInputEvtType.KeyUp, code: event.code } );
		} );

		// Anything held when focus or the lock goes away would otherwise stay
		// "pressed" forever.
		window.addEventListener(
			"blur",
			() => this.SendInputInternal( { kind: EInputEvtType.ReleaseAll } ),
		);
		document.addEventListener(
			"pointerlockchange",
			() => this.SendInputInternal( { kind: EInputEvtType.ReleaseAll } ),
		);
	}

	private WirePointerInternal(): void {
		this._canvas.addEventListener(
			"contextmenu",
			( event ) => event.preventDefault(),
		);

		// Pointer events only reach the canvas while it has the pointer lock
		// (the menu overlay covers it otherwise).
		this._canvas.addEventListener( "pointerdown", ( event ) => {
			if ( event.button === 1 ) {
				event.preventDefault();
			} // the middle button drags the view, not the page (autoscroll)
			this.SendInputInternal(
				{ kind: EInputEvtType.PointerDown, button: event.button },
			);
		} );
		this._canvas.addEventListener(
			"pointerup",
			( event ) => this.SendInputInternal(
				{ kind: EInputEvtType.PointerUp, button: event.button },
			),
		);
		this._canvas.addEventListener( "pointermove", ( event ) => {
			// A free cursor (no pointer lock) also says where it is on the game
			// view, 0..1 - edge scrolling, picking.
			const rect = this._rect ??= this._canvas.getBoundingClientRect();
			const where = !this.IsLocked && rect.width > 0 && rect.height > 0
				? {
					x: ( event.clientX - rect.left ) / rect.width,
					y: ( event.clientY - rect.top ) / rect.height,
				}
				: {};
			this.SendInputInternal(
				{
					kind: EInputEvtType.PointerMove,
					dx: event.movementX,
					dy: event.movementY,
					...where,
				},
			);
		} );
		this._canvas.addEventListener(
			"pointerleave",
			() => this.SendInputInternal( { kind: EInputEvtType.PointerLeave } ),
		);
		this._canvas.addEventListener( "wheel", ( event ) => {
			event.preventDefault(); // the wheel zooms the view, not the page
			this.SendInputInternal( { kind: EInputEvtType.Wheel, dy: event.deltaY } );
		}, { passive: false } );
	}

	/**
	 * The Gamepad API has no events for buttons and sticks: read the first
	 * connected pad every frame and send its state when it changes (rounded, so
	 * a resting stick's jitter doesn't flood the worker). An unplugged pad
	 * sends nothing pressed, so nothing stays held.
	 */
	private WireGamepadInternal(): void {
		let last = "";
		const poll = (): void => {
			const pad = [...( navigator.getGamepads?.() ?? [] )].find(
				( candidate ) => candidate?.connected,
			);
			const round = ( value: number ): number => FMath.Round(
				value * 100,
			) / 100;
			const buttons = pad
				? pad.buttons.map( ( button ) => round( button.value ) )
				: [];
			const axes = pad ? pad.axes.map( round ) : [];
			const state = JSON.stringify( [buttons, axes] );

			if ( state !== last && ( pad || last !== "" ) ) {
				this.SendInputInternal( { kind: EInputEvtType.Gamepad, buttons, axes } );
			}
			last = pad ? state : "";
			requestAnimationFrame( poll );
		};
		requestAnimationFrame( poll );
	}

	/**
	 * Browsers only let audio start after a user gesture: the first click or
	 * key press resumes the AudioContext.
	 */
	private WireAudioUnlockInternal(): void {
		const unlockOnce = () => {
			this._workers.AudioPlayer?.Resume();
			window.removeEventListener( "pointerdown", unlockOnce );
			window.removeEventListener( "keydown", unlockOnce );
		};
		window.addEventListener( "pointerdown", unlockOnce );
		window.addEventListener( "keydown", unlockOnce );
	}

	private get IsLocked(): boolean {
		return document.pointerLockElement === this._canvas;
	}

	/**
	 * Lets go of every key and button (the developer console took the
	 * keyboard).
	 */
	public ReleaseAll(): void {
		this.SendInputInternal( { kind: EInputEvtType.ReleaseAll } );
	}

	private SendInputInternal( event: FInputEvent ): void {
		const message: FMainToGameLogicMessage = {
			type: EGameLogicMsg.Input,
			event,
		};
		this._workers.GameLogicWorker.postMessage( message );
	}
}

/** @deprecated Use CSDomInputBridge. */
export { CSDomInputBridge as DomInputBridge };
