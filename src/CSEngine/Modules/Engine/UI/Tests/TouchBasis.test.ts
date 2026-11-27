// @vitest-environment jsdom
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSInputService } from "@cse/core/Engine/Services/InputService";
import { nextTick, reactive } from "vue";
import { expect, it, vi } from "vitest";
import { CSChannelHub } from "@cse/core/Engine/Core/Channels";
import { TouchControls } from "../Source/Runtime/TouchControls";

const Action = ( Name: string, Touch: string ) => ( {
	Name,
	Label: Name,
	Category: "",
	Touch,
	Binding: { Keyboard: ["", ""], Gamepad: "" },
} );

const snapshot = {
	op: "bindings",
	manifest: "FirstPerson",
	activeMap: "OnFoot",
	maps: [{
		Name: "OnFoot",
		Actions: [
			Action( "MoveForward", "MoveStick" ),
			Action( "MoveBack", "MoveStick" ),
			Action( "MoveLeft", "MoveStick" ),
			Action( "MoveRight", "MoveStick" ),
			Action( "LookUp", "LookStick" ),
			Action( "LookDown", "LookStick" ),
			Action( "LookLeft", "LookStick" ),
			Action( "LookRight", "LookStick" ),
		],
	}],
};

it(
	"maps a touch stick onto the same move vector as a physical stick",
	async () => {
		const page = reactive( {
			State: {
				loading: { visible: false },
				menu: { visible: false },
			},
			Pause: vi.fn(),
			SetTouchMode: vi.fn(),
		} );
		const channels = new CSChannelHub();
		const sent: { op: string; action?: string; value?: number; }[] = [];

		channels.Connect( ( _channel, payload ) => {
			sent.push( payload as never );
		} );
		const touch = new TouchControls( channels, page );
		const input = new CSInputService();

		input.CapturePlayerInput = true;
		channels.Deliver( "settings", {
			op: "definitions",
			definitions: [],
			values: { TouchControls: true },
		} );
		await nextTick();
		channels.Deliver( "input", snapshot );

		const apply = (): void => {
			for ( const message of sent ) {
				if ( message.op === "touch" ) {
					input.SetTouch( message.action!, message.value! );
				}
			}
			sent.length = 0;
		};
		const move = (
			stick: "MoveStick" | "LookStick",
			x: number,
			y: number,
		): [number, number] => {
			sent.length = 0;
			touch.State[stick]!.Press( x, y );
			apply();
			return input.GetInputVector();
		};

		// Screen-up is negative Y. That is the vector the mover treats as
		// Blender forward (+Y): [0, -1].
		expect( move( "MoveStick", 0, -40 ) ).toEqual( [0, -1] );
		expect( move( "MoveStick", 0, 40 ) ).toEqual( [0, 1] );
		expect( move( "MoveStick", -40, 0 ) ).toEqual( [-1, 0] );
		expect( move( "MoveStick", 40, 0 ) ).toEqual( [1, 0] );
		touch.State.MoveStick!.Release();
		apply();
		expect( input.GetInputVector() ).toEqual( [0, 0] );
		// The look stick turns the view. It does not walk.
		expect( move( "LookStick", 0, -40 ) ).toEqual( [0, 0] );
		expect( input.ActionValue( "LookUp" ) ).toBe( 1 );
	},
);
