// @vitest-environment jsdom
// @vitest-environment-options {"url": "http://test.invalid/"}
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { CSInputService } from "../Source/Engine/Services/InputService";
import {
	EGameLogicMsg,
	EInputEvtType,
} from "../Source/Workers/Common/CommonEnums";
import {
	CSDomInputBridge,
} from "../Source/Workers/OrchestratorUtils/DomInputBridge";
import type {
	CSGameWorkers,
} from "../Source/Workers/OrchestratorUtils/GameWorkers";
import type {
	FInputEvent,
} from "../Source/Workers/Protocol/GameLogicProtocol";
import { TestProjectInput } from "./InputFixture";

it(
	"uses the physical key and the stick, not the typed character",
	() => {
		const sent: unknown[] = [];
		const workers = {
			GameLogicWorker: {
				postMessage: ( message: unknown ): void => {
					sent.push( message );
				},
			},
		};
		const canvas = document.createElement( "canvas" );

		new CSDomInputBridge(
			workers as unknown as CSGameWorkers,
			canvas,
		);
		// key "z" is the character. code is the physical W position.
		window.dispatchEvent( new KeyboardEvent( "keydown", {
			code: "KeyW",
			key: "z",
		} ) );
		const message = sent.at( -1 ) as {
			type: EGameLogicMsg;
			event: FInputEvent;
		};

		expect( message ).toEqual( {
			type: EGameLogicMsg.Input,
			event: { kind: EInputEvtType.KeyDown, code: "KeyW" },
		} );

		const input = new CSInputService();

		input.System.Install( TestProjectInput );
		input.CapturePlayerInput = true;
		input.Handle( message.event );
		// Same vector the mover treats as Blender forward (+Y).
		expect( input.GetInputVector() ).toEqual( [0, -1] );
		input.Handle( { kind: EInputEvtType.KeyUp, code: "KeyW" } );

		const pad = ( axes: number[] ): void => {
			input.Handle( {
				kind: EInputEvtType.Gamepad,
				buttons: [],
				axes,
			} );
		};

		// Browser stick Y is negative when the stick is pushed up.
		pad( [0, -1, 0, 0] );
		expect( input.GetInputVector() ).toEqual( [0, -1] );
		pad( [0, 1, 0, 0] );
		expect( input.GetInputVector() ).toEqual( [0, 1] );
		pad( [-1, 0, 0, 0] );
		expect( input.GetInputVector() ).toEqual( [-1, 0] );
		pad( [1, 0, 0, 0] );
		expect( input.GetInputVector() ).toEqual( [1, 0] );
		// The right stick looks. It does not walk.
		pad( [0, 0, 0, -1] );
		expect( input.GetInputVector() ).toEqual( [0, 0] );
	},
);
