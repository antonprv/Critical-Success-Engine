// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import {
	MouseAxes,
	type FInputManifest,
} from "../Source/Engine/Input/InputActions";
import { CSInputService } from "../Source/Engine/Services/InputService";
import { EInputEvtType } from "../Source/Workers/Common/CommonEnums";

function Service(): CSInputService {
	const input = new CSInputService();
	const manifest: FInputManifest = {
		FileVersion: 1,
		Name: "Mouse",
		DefaultMap: "Main",
		ActionMaps: [
			{
				Name: "Main",
				Actions: MouseAxes.map(
					( code ) => ( {
						Name: code,
						Label: code,
						Category: "",
						Default: {
							Keyboard: ["", ""],
							Gamepad: "",
							Additional: [code],
						},
					} ),
				),
			},
		],
	};
	input.System.Register( "Mouse", manifest );
	input.System.UseManifest( "Mouse" );
	input.CapturePlayerInput = true;
	return input;
}

it.each( [[0, -0.25, 0], [1, 2, 0], [2, 0, -0.5], [3, 0, 3]] )(
	"maps mouse direction %i and clears it at the frame boundary",
	( index, dx, dy ) => {
		const input = Service(),
			code = MouseAxes[index]!;
		input.Handle( { kind: EInputEvtType.PointerMove, dx, dy } );
		// A camera read must not consume the action binding.
		input.ConsumeLookDelta();
		expect( input.ActionValue( code ) )
			.toBe( Math.min( 1, Math.abs( dx || dy ) ) );
		expect( input.IsActionDown( code ) ).toBe( true );
		expect( input.ActionJustPressedPhysics( code ) ).toBe( true );
		expect( input.ActionValue( MouseAxes[index ^ 1]! ) ).toBe( 0 );
		input.EndFrame();
		expect( input.ActionValue( code ) ).toBe( 0 );
		expect( input.IsActionDown( code ) ).toBe( false );
		expect( input.ActionJustPressedPhysics( code ) ).toBe( true );
		input.EndPhysicsStep();
		expect( input.ActionJustPressedPhysics( code ) ).toBe( false );
	},
);

it.each( [-100, 100] )(
	"maps wheel direction %i independently of wheel consumption and capture",
	( dy ) => {
		const input = Service(),
			code = MouseAxes[dy < 0 ? 4 : 5]!;
		input.Handle( { kind: EInputEvtType.Wheel, dy } ); input.ConsumeWheel();
		expect( input.ActionValue( code ) ).toBe( 1 );
		input.CapturePlayerInput = false;
		expect( input.ActionValue( code ) ).toBe( 0 );
		input.Handle( { kind: EInputEvtType.Wheel, dy } );
		input.CapturePlayerInput = true;
		expect( input.ActionValue( code ) ).toBe( 0 );
	},
);
