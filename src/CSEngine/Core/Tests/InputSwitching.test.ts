// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { SceneRegistry } from "../Source/Engine/Scenes/SceneRegistry";
import { EUiMsg } from "../Source/Workers/Common/CommonEnums";
import { Harness } from "./Harness";
import type { StreamBatch } from "@cse/datastream";
import {
	ChannelAck, ChannelBatch, ReadChannelBatch,
} from "./ChannelBatches";

/**
 * Three scenes of one project: one plays with the First Person controls, one
 * names none, one names a manifest that isn't there.
 */
function Project() {
	const registry = new SceneRegistry()
		.Register(
			{
				id: "shooter",
				name: "Shooter",
				description: "",
				input: "FirstPerson",
				entities: [],
			},
		)
		.Register(
			{ id: "plain", name: "Plain", description: "", entities: [] },
		)
		.Register(
			{
				id: "broken",
				name: "Broken",
				description: "",
				input: "Ghost",
				entities: [],
			},
		);

	return new Harness( registry );
}

describe( "switching input manifests with the game (level 1)", () => {
	it(
		"a scene puts the manifest it names in use; a scene that names none "
			+ "gets the project's default",
		async () => {
			const harness = Project();
			// the harness project's default, from the start
			expect( harness.runtime.Input.System.ActiveManifest )
				.toBe( "Tests" );
			await harness.BootToScene(); // the first scene: "shooter"
			expect(
				[
					harness.runtime.Input.System.ActiveManifest,
					harness.runtime.Input.System.ActiveMap,
				],
			).toEqual( ["FirstPerson", "OnFoot"] );
			expect( harness.runtime.Input.Map.Codes( "Fire" ) )
				.toEqual( ["Mouse0", "Pad:RT"] );
			harness.ui.Receive( { type: EUiMsg.LoadScene, sceneId: "plain" } );
			await harness.Pump();
			expect( harness.runtime.Input.System.ActiveManifest )
				.toBe( "Tests" );
		},
	);

	it(
		"a scene naming a manifest the project doesn't have fails to load, "
			+ "saying which",
		async () => {
			const harness = Project();
			await harness.BootToScene();
			harness.ui.Receive( { type: EUiMsg.LoadScene, sceneId: "broken" } );
			await harness.Pump();
			expect(
				harness.UiMessages( EUiMsg.LoadFailed )
					.map( ( m ) => m["message"] ),
			).toEqual( ["The project has no input manifest \"Ghost\""] );
			// what was in use stays
			expect( harness.runtime.Input.System.ActiveManifest )
				.toBe( "FirstPerson" );
		},
	);
} );

describe( "the player's bindings in the storage", () => {
	it(
		"the runtime loads them (key Input) once the project's input manifests "
			+ "are in",
		async () => {
			const {
				CSMemoryBackend,
				CSSettingsStorage,
			} = await import( "../Source/Engine/Storage/SettingsStorage" );
			const storage = new CSSettingsStorage( new CSMemoryBackend() );
			await storage.Open();
			storage.Set(
				"Input",
				{
					FirstPerson: {
						OnFoot: {
							Fire: { Keyboard: ["KeyF", ""], Gamepad: "Pad:RT" },
						},
					},
				},
			);
			const harness = new Harness(
				new SceneRegistry().Register(
					{
						id: "s",
						name: "S",
						description: "",
						input: "FirstPerson",
						entities: [],
					},
				),
				undefined,
				undefined,
				storage,
			);
			await harness.BootToScene();
			expect( harness.runtime.Input.Map.Codes( "Fire" ) )
				.toEqual( ["KeyF", "Pad:RT"] );
			expect( harness.runtime.Context.Storage ).toBe( storage );
		},
	);
} );

describe( "the controls screen's channel in the runtime", () => {
	it(
		"a request from the page is answered with the bindings of the manifest "
			+ "in use",
		async () => {
			const {
				CSChannelHub,
			} = await import( "../Source/Engine/Core/Channels" );
			const channels = new CSChannelHub();
			const harness = new Harness(
				new SceneRegistry().Register(
					{
						id: "s",
						name: "S",
						description: "",
						input: "CoinHunt",
						entities: [],
					},
				),
				channels,
			);
			await harness.BootToScene();
			// the page took the engine's first batch: the next may go
			harness.ui.Receive( { type: EUiMsg.Channel, batch: ChannelAck() } );
			harness.ui.Receive(
				{
					type: EUiMsg.Channel,
					batch: ChannelBatch( [["input", { op: "request" }]] ),
				},
			);
			// the page takes each batch (acknowledges it): the answer goes out
			for ( let i = 0; i < 3; i++ ) {
				await Promise.resolve();
				harness.ui.Receive(
					{ type: EUiMsg.Channel, batch: ChannelAck() },
				);
			}
			const answer = harness.ui.sent
				.filter(
					( m ) => ( m as { type: EUiMsg; } ).type === EUiMsg.Channel,
				)
				.flatMap(
					( m ) => ReadChannelBatch(
						( m as { batch: StreamBatch; } ).batch,
					) as [string, unknown][],
				)
				.filter( ( [channel] ) => channel === "input" )
				.at( -1 )![1] as {
				manifest: string;
				maps: { Actions: { Name: string; }[]; }[];
			};
			expect( answer.manifest ).toBe( "CoinHunt" );
			expect( answer.maps[0]!.Actions.map( ( a ) => a.Name ) )
				.toContain( "Restart" );
		},
	);
} );
