// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import {
	CSInputMap,
	ParseInputManifest,
} from "../Source/Engine/Input/InputActions";

it(
	"retains additional keyboard mouse and gamepad codes through parsing "
		+ "defaults rebinding and saved overrides",
	() => {
		const manifest = ParseInputManifest(
			JSON.stringify(
				{
					FileVersion: 1,
					Name: "Game",
					DefaultMap: "Play",
					ActionMaps: [
						{
							Name: "Play",
							Actions: [
								{
									Name: "Jump",
									Default: {
										Keyboard: ["Space", "KeyJ"],
										Gamepad: "Pad:A",
										Additional: ["Mouse4", "KeyK", "Pad:B"],
									},
								},
							],
						},
					],
				},
			),
		);
		const map = new CSInputMap( manifest.ActionMaps[0]!.Actions );
		expect( map.Codes( "Jump" ) )
			.toEqual( ["Space", "KeyJ", "Pad:A", "Mouse4", "KeyK", "Pad:B"] );
		map.Rebind( "Jump", "KeyboardPrimary", "KeyL" );
		const saved = map.Save();
		saved["Jump"]!.Additional!.push( "Mouse2" );
		expect( map.Codes( "Jump" ) ).not.toContain( "Mouse2" );
		map.Load( saved ); expect( map.Codes( "Jump" ) ).toContain( "Mouse2" );
		map.Reset(); expect( map.Codes( "Jump" ) ).toContain( "Space" );
		expect( map.Codes( "Jump" ) ).not.toContain( "Mouse2" );
		const binding = map.Binding( "Jump" )!; binding.Additional!.length = 0;
		expect( map.Binding( "Jump" )!.Additional ).toHaveLength( 3 );
		map.Load(
			{
				Jump: {
					Keyboard: ["", ""],
					Gamepad: "",
					Additional: [1],
				} as never,
			},
		);
		expect( map.Codes( "Jump" ) ).toContain( "Pad:B" );
	},
);

it( "rejects malformed additional bindings in input manifests", () => {
	const raw = {
		Name: "Game",
		ActionMaps: [
			{
				Name: "Play",
				Actions: [{ Name: "Jump", Default: { Additional: [1] } }],
			},
		],
	};
	expect( () => ParseInputManifest( JSON.stringify( raw ) ) )
		.toThrow( "additional bindings" );
} );
