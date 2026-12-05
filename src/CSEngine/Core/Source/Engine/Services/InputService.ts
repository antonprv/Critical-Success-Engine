// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import type { FScriptInputSnapshot } from "@cse/scripting";
import { EInputEvtType } from "../../Workers/Common/CommonEnums";
import type { FInputEvent } from "../../Workers/Protocol/GameLogicProtocol";
import {
	CSInputSystem,
	MouseAxes,
	PadAxes,
	PadButtons,
	type CSInputMap,
} from "../Input/InputActions";

/**
 * Keyboard and mouse state ("Mouse0", "Mouse1"... for buttons). While
 * `CapturePlayerInput` is false every query reports nothing pressed.
 * `JustPressed` lasts one rendered frame; `JustPressedPhysics` lasts until the
 * next physics step.
 */
/**
 * Empties a set that is usually empty already: V8's clear() makes the set a new
 * table even then, and these are cleared every frame.
 */
function Empty( set: Set<string> ): void {
	if ( set.size > 0 ) {
		set.clear();
	}
}

/**
 * How far a stick must move before it counts; past it, the value is rescaled to
 * start at 0.
 */
const DeadZone = 0.2;

export class CSInputService {
	/**
	 * The project's input manifests and the action map in force (the engine
	 * defines no actions of its own).
	 */
	public readonly System = new CSInputSystem();

	/** The action map in force. */
	public get Map(): CSInputMap {
		return this.System.Map;
	}

	/** The actions that build the move vector. */
	public MoveForwardAction = "MoveForward";

	public MoveBackAction = "MoveBack";

	public MoveLeftAction = "MoveLeft";

	public MoveRightAction = "MoveRight";

	private bCaptureEnabled = false;

	private bFramePaused = false;

	/** Gamepad buttons and stick directions, 0..1. */
	private readonly _pad = new Map<string, number>();

	private readonly _mouseAxes = new Map<string, number>();

	/**
	 * Actions pressed from the screen (the touch scheme), 0..1, by action name.
	 */
	private readonly _touch = new Map<string, number>();

	private readonly _touchDown = new Set<string>();

	private readonly _touchJustFrame = new Set<string>();

	private readonly _touchJustPhysics = new Set<string>();

	private readonly _down = new Set<string>();

	private readonly _justPressedFrame = new Set<string>();

	private readonly _justPressedPhysics = new Set<string>();

	private _lookDx = 0;

	private _lookDy = 0;

	private _cursor: [number, number] | null = null;

	private _wheel = 0;

	public get CapturePlayerInput(): boolean {
		return this.bCaptureEnabled;
	}

	public set CapturePlayerInput( value: boolean ) {
		if ( this.bCaptureEnabled === value ) {
			return;
		}
		this.bCaptureEnabled = value;
		if ( !value ) {
			this.ReleaseAllInternal();
		}
	}

	/** Suspend gameplay input without changing the UI capture setting. */
	public SetFramePaused( paused: boolean ): void {
		if ( this.bFramePaused !== paused ) {
			this.bFramePaused = paused;
			this.ReleaseAllInternal();
		}
	}

	public Handle( event: FInputEvent ): void {
		switch ( event.kind ) {
			case EInputEvtType.KeyDown:
				this.PressInternal( event.code );
				break;
			case EInputEvtType.KeyUp:
				this._down.delete( event.code );
				break;
			case EInputEvtType.PointerDown:
				this.PressInternal( `Mouse${ event.button }` );
				break;
			case EInputEvtType.PointerUp:
				this._down.delete( `Mouse${ event.button }` );
				break;
			case EInputEvtType.PointerMove:
				if ( this.bCaptureEnabled ) {
					this._lookDx += event.dx;
					this._lookDy += event.dy;
					this.MouseAxisInternal( 0, event.dx );
					this.MouseAxisInternal( 2, event.dy );
				}
				// A locked pointer has no position: the last one known stays.
				if ( event.x !== undefined && event.y !== undefined ) {
					this._cursor = [event.x, event.y];
				}
				break;
			case EInputEvtType.Gamepad:
				this.HandleGamepadInternal( event.buttons, event.axes );
				break;
			case EInputEvtType.PointerLeave:
				this._cursor = null;
				break;
			case EInputEvtType.Wheel:
				if ( this.bCaptureEnabled ) {
					this._wheel += event.dy;
					this.MouseAxisInternal( 4, event.dy );
				}
				break;
			case EInputEvtType.ReleaseAll:
				this.ReleaseAllInternal();
				break;
		}
	}

	/**
	 * Gamepad values become codes like keys: pressed past half way (a stick
	 * too), with their analog value kept.
	 */
	private HandleGamepadInternal( buttons: number[], axes: number[] ): void {
		const values = new Map<string, number>();
		PadButtons.forEach(
			( code, i ) => values.set( code, buttons[i] ?? 0 ),
		);
		for ( let stick = 0; stick < 4; stick++ ) {
			const v = axes[stick] ?? 0;
			const beyond = FMath.Max(
				0,
				( FMath.Abs( v ) - DeadZone ) / ( 1 - DeadZone ),
			);
			values.set( PadAxes[stick * 2]!, v < 0 ? beyond : 0 );
			values.set( PadAxes[stick * 2 + 1]!, v > 0 ? beyond : 0 );
		}
		for ( const [code, value] of values ) {
			this._pad.set( code, value );
			if ( value > 0.5 ) {
				this.PressInternal( code );
			}
			else {
				this._down.delete( code );
			}
		}
	}

	/**
	 * Directional frame pulses, independent of consuming camera/wheel deltas.
	 */
	private MouseAxisInternal( index: number, delta: number ): void {
		if ( !Number.isFinite( delta ) || delta === 0 ) {
			return;
		}
		const code = MouseAxes[index + ( delta > 0 ? 1 : 0 )]!;
		this._mouseAxes.set(
			code,
			Math.min(
				1,
				( this._mouseAxes.get( code ) ?? 0 ) + Math.abs( delta ),
			),
		);
		this.PressInternal( code );
	}

	private PressInternal( code: string ): void {
		if ( !this.bCaptureEnabled ) {
			return;
		}
		if ( !this._down.has( code ) ) {
			this._justPressedFrame.add( code );
			this._justPressedPhysics.add( code );
		}
		this._down.add( code );
	}

	private ReleaseAllInternal(): void {
		this._touch.clear();
		this._touchDown.clear();
		this._touchJustFrame.clear();
		this._touchJustPhysics.clear();
		this._down.clear();
		this._justPressedFrame.clear();
		this._justPressedPhysics.clear();
		this._lookDx = 0;
		this._lookDy = 0;
		this._wheel = 0;
		this._pad.clear();
		this._mouseAxes.clear();
	}

	public IsKeyDown( code: string ): boolean {
		return this.bCaptureEnabled && this._down.has( code );
	}

	public JustPressed( code: string ): boolean {
		return this.bCaptureEnabled && this._justPressedFrame.has( code );
	}

	public JustPressedPhysics( code: string ): boolean {
		return this.bCaptureEnabled && this._justPressedPhysics.has( code );
	}

	//#region actions

	public IsActionDown( name: string ): boolean {
		if ( this._touchDown.has( name ) ) {
			return true;
		}
		for ( const code of this.Map.Codes( name ) ) {
			if ( this.IsKeyDown( code ) ) {
				return true;
			}
		}
		return false;
	}

	public ActionJustPressed( name: string ): boolean {
		if ( this._touchJustFrame.has( name ) ) {
			return true;
		}
		for ( const code of this.Map.Codes( name ) ) {
			if ( this.JustPressed( code ) ) {
				return true;
			}
		}
		return false;
	}

	public ActionJustPressedPhysics( name: string ): boolean {
		if ( this._touchJustPhysics.has( name ) ) {
			return true;
		}
		for ( const code of this.Map.Codes( name ) ) {
			if ( this.JustPressedPhysics( code ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * An action pressed from the screen (the touch scheme): 0..1, pressed past
	 * half way - with the keys and the gamepad.
	 */
	public SetTouch( name: string, value: number ): void {
		if ( !this.bCaptureEnabled || this.bFramePaused ) {
			return;
		}
		this._touch.set( name, value );
		if ( value <= 0.5 ) {
			this._touchDown.delete( name );
			return;
		}
		if ( this._touchDown.has( name ) ) {
			return;
		}
		this._touchDown.add( name );
		this._touchJustFrame.add( name );
		this._touchJustPhysics.add( name );
	}

	/**
	 * How hard the action is pressed, 0..1: 1 for a key, the trigger's or
	 * stick's travel for a gamepad.
	 */
	public ActionValue( name: string ): number {
		if ( !this.bCaptureEnabled ) {
			return 0;
		}
		// asked for every action every frame: no arrays made on the way
		let value = this._touch.get( name ) ?? 0;

		for ( const code of this.Map.Codes( name ) ) {
			const pressed = this._mouseAxes.get( code ) ?? this._pad.get( code )
				?? ( this._down.has( code ) ? 1 : 0 );

			if ( pressed > value ) {
				value = pressed;
			}
		}
		return value;
	}

	/**
	 * Godot's Input.GetVector(left, right, forward, back) over the Move actions
	 * (keys and the stick together): x = right - left, y = back - forward (so
	 * pushing forward gives a NEGATIVE y). Length is clamped to 1.
	 */
	public GetMoveVector(): [number, number] {
		return this.WriteMoveVectorInternal( [0, 0] );
	}

	private WriteMoveVectorInternal(
		into: [number, number],
	): [number, number] {
		const x = this.ActionValue( this.MoveRightAction ) - this.ActionValue(
			this.MoveLeftAction,
		);
		const y = this.ActionValue( this.MoveBackAction ) - this.ActionValue(
			this.MoveForwardAction,
		);
		const length = FMath.Length2( x, y );

		into[0] = length > 1 ? x / length : x;
		into[1] = length > 1 ? y / length : y;
		return into;
	}

	/**
	 * Every action's state at once: what C# components see in OnInputUpdate
	 * (pressed, just pressed, values above 0, the move vector).
	 */
	public Snapshot(): FScriptInputSnapshot {
		// asked every frame: the same snapshot written again (whoever keeps
		// it copies it - ScriptRuntime does), nothing made while nothing is
		// held
		const snapshot = this._snapshot;
		const values = snapshot.Values;

		snapshot.Down.length = 0;
		snapshot.JustPressed.length = 0;
		this.WriteMoveVectorInternal( snapshot.Move );
		for ( const name in values ) {
			delete values[name];
		}
		for ( const { Name } of this.Map.Actions ) {
			if ( this.IsActionDown( Name ) ) {
				snapshot.Down.push( Name );
			}
			if ( this.ActionJustPressed( Name ) ) {
				snapshot.JustPressed.push( Name );
			}
			const value = this.ActionValue( Name );

			if ( value > 0 ) {
				values[Name] = value;
			}
		}
		return snapshot;
	}

	private readonly _snapshot: FScriptInputSnapshot = {
		Down: [], JustPressed: [], Values: {}, Move: [ 0, 0 ],
	};

	/** The move vector's old name. */
	public GetInputVector(): [number, number] {
		return this.GetMoveVector();
	}

	//#endregion

	/**
	 * Where the cursor is on the game view, 0..1 from the top left (free-cursor
	 * scenes); null when it is outside or the game has no input.
	 */
	public get Cursor(): [number, number] | null {
		return this.bCaptureEnabled ? this._cursor : null;
	}

	/**
	 * Wheel movement since the last call, in the browser's units (about 100 per
	 * notch; positive: towards the user).
	 */
	public ConsumeWheel(): number {
		const wheel = this._wheel;
		this._wheel = 0;
		return wheel;
	}

	/**
	 * Mouse movement in pixels since the last call (Godot's GetCameraVector -
	 * reading it resets it).
	 */
	public ConsumeLookDelta(): [number, number] {
		const result: [number, number] = [this._lookDx, this._lookDy];
		this._lookDx = 0;
		this._lookDy = 0;
		return result;
	}

	/** Called by the runtime at the end of each rendered frame. */
	public EndFrame(): void {
		if ( this._mouseAxes.size > 0 ) {
			for ( const code of this._mouseAxes.keys() ) {
				this._down.delete( code );
			}
			this._mouseAxes.clear();
		}
		Empty( this._justPressedFrame );
		Empty( this._touchJustFrame );
	}

	/** Called by the runtime after each physics step's scripts ran. */
	public EndPhysicsStep(): void {
		Empty( this._justPressedPhysics );
		Empty( this._touchJustPhysics );
	}
}

/** @deprecated Use CSInputService. */
export { CSInputService as InputService };
