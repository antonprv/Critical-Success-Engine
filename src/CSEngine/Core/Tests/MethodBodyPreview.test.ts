// @vitest-environment jsdom
// @vitest-environment-options {"url": "http://127.0.0.1:4173/"}
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mount } from "@vue/test-utils";
import type { DefineComponent } from "vue";
import { expect, it, vi } from "vitest";
import GameHost from
	"../../../CSEditor/Programs/Editor/UIComponents/GameHost.vue";
import { Component } from "../Source/Engine/Core/Component";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { SceneRegistry } from "../Source/Engine/Scenes/SceneRegistry";
import { CSGameOrchestrator } from "../Source/Workers/Orchestrator";
import { LinkEditorPreview } from
	"../Source/Workers/OrchestratorUtils/EditorPreview";
import type { FMainToGameLogicMessage } from
	"../Source/Workers/Protocol/GameLogicProtocol";
import { Harness } from "./Harness";

const GameOrigin = "http://127.0.0.1:4321";

class Counter extends Component {
	public Value = 1;

	public Read(): number {
		return this.Value;
	}
}

function Deliver(
	target: EventTarget, data: unknown, origin: string, source: Window,
): void {
	target.dispatchEvent( new MessageEvent( "message", {
		data, origin, source,
	} ) );
}

it( "applies a preview method body without navigating", async () => {
	const registry = new SceneRegistry().Register( {
		id: "play", name: "play", description: "",
		entities: [
			Ent( "Player", [Comp( Counter )], { localEntityId: "player" } ),
		],
	} );
	const harness = new Harness( registry );

	await harness.BootToScene();
	const player = harness.runtime.Context.World.FindByName( "Player" )!;
	const counter = player.GetComponent( Counter )!;

	counter.Value = 7;
	const playerId = player.Id;
	const host = Object.create( CSGameOrchestrator.prototype ) as {
		_workers: {
			GameLogicWorker: {
				postMessage( message: FMainToGameLogicMessage ): void;
			};
		};
	};

	host._workers = {
		GameLogicWorker: {
			postMessage( message ) {
				harness.runtime.HandleMainMessage( message );
			},
		},
	};
	const Host = GameHost as unknown as DefineComponent<{
		url: string;
		methodRequest?: {
			id: number;
			componentName: string;
			methodName: string;
			body: string;
		} | null;
	}>;
	const view = mount( Host, {
		attachTo: document.body,
		props: { url: `${ GameOrigin }/` },
	} );

	try {
		const frame = view.get( "iframe" ).element as HTMLIFrameElement;
		const src = frame.getAttribute( "src" );
		const child = frame.contentWindow!;
		const parent = child.parent as Window;

		vi.spyOn( child, "postMessage" ).mockImplementation( ( data ) => {
			Deliver( child, data, window.location.origin, parent );
		} );
		vi.spyOn( parent, "postMessage" ).mockImplementation( ( data ) => {
			Deliver( window, data, GameOrigin, child );
		} );
		LinkEditorPreview( host as unknown as CSGameOrchestrator, child );
		await view.setProps( {
			methodRequest: {
				id: 6, componentName: "Counter", methodName: "Read",
				body: "return this.Value + 3;",
			},
		} );
		await vi.waitFor( () => {
			expect( view.emitted( "previewMethodBody" ) ).toEqual( [[{
				id: 6, result: "applied",
			}]] );
		} );
		expect( counter.Read() ).toBe( 10 );
		expect( counter.Value ).toBe( 7 );
		expect( player.Id ).toBe( playerId );
		expect( player.IsDestroyed ).toBe( false );
		expect( view.get( "iframe" ).element ).toBe( frame );
		expect( frame.getAttribute( "src" ) ).toBe( src );
	} finally {
		view.unmount();
	}
} );
