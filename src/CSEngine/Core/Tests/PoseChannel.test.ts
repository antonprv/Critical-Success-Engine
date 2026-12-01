// @vitest-environment jsdom
// @vitest-environment-options {"url": "http://127.0.0.1:4173/"}
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mount } from "@vue/test-utils";
import type { DefineComponent } from "vue";
import { expect, it, vi } from "vitest";
import { Ent } from "../Source/Engine/Core/EntityManifest";
import type { FScenePoseSnapshot } from
	"../Source/Engine/Scenes/SceneManager";
import { SceneRegistry } from "../Source/Engine/Scenes/SceneRegistry";
import { CSGameOrchestrator } from "../Source/Workers/Orchestrator";
import * as OrchestratorApi from "../Source/Workers/Orchestrator";
import type { FMainToGameLogicMessage } from
	"../Source/Workers/Protocol/GameLogicProtocol";
import { LinkEditorPreview } from
	"../Source/Workers/OrchestratorUtils/EditorPreview";
import { MatchLivePoses, ReadLiveSnapshot } from
	"../../../CSEditor/Modules/SceneEdit/Source/LivePoses";
import GameHost from
	"../../../CSEditor/Programs/Editor/UIComponents/GameHost.vue";
import { Harness } from "./Harness";

const GameOrigin = "http://127.0.0.1:4321";

it( "preserves the legacy game orchestrator constructor", () => {
	expect( OrchestratorApi.Orchestrator ).toBe(
		OrchestratorApi.CSGameOrchestrator,
	);
} );

/**
 * jsdom delivers postMessage but leaves origin and source empty.
 * A browser sets the sender. The payloads stay real.
 */
function Deliver(
	target: EventTarget, data: unknown, origin: string, source: Window,
): void {
	target.dispatchEvent( new MessageEvent( "message", {
		data, origin, source,
	} ) );
}

it( "returns a worker snapshot through the preview iframe", async () => {
	const harness = new Harness( new SceneRegistry().Register( {
		id: "axes",
		name: "axes",
		description: "",
		entities: [
			Ent( "Lamp", [], { position: [2, 3, -4] } ),
			Ent( "Box", [], { localEntityId: "box" } ),
		],
	} ) );

	await harness.BootToScene();
	const host = Object.create( CSGameOrchestrator.prototype ) as {
		_workers: {
			GameLogicWorker: {
				postMessage( message: FMainToGameLogicMessage ): void;
			};
		};
		CaptureAuthoredPoses( expectedSceneId?: string, membershipOnly?: boolean, knownMembershipRevision?: string ): Promise<FScenePoseSnapshot | null>;
	};

	host._workers = {
		GameLogicWorker: {
			postMessage( message ) {
				harness.runtime.HandleMainMessage( message );
			},
		},
	};
	const Host = GameHost as unknown as DefineComponent<{
		url: string; poseRequest?: { id: number; expectedSceneId?: string; membershipOnly?: true; knownMembershipRevision?: string; };
	}>;
	const view = mount( Host, {
		attachTo: document.body,
		props: { url: `${ GameOrigin }/` },
	} );

	try {
		const frame = view.get( "iframe" ).element as HTMLIFrameElement;
		const child = frame.contentWindow!;
		const parent = child.parent as Window;

		expect( child.location.search ).toContain( "cseEditorOrigin=" );
		expect( window.location.origin )
			.toBe( "http://127.0.0.1:4173" );
		// jsdom's iframe parent is not the editor window object. The browser
		// fills origin and source; the reply is delivered to the editor.
		vi.spyOn( child, "postMessage" ).mockImplementation( ( data ) => {
			Deliver( child, data, window.location.origin, parent );
		} );
		vi.spyOn( parent, "postMessage" ).mockImplementation( ( data ) => {
			Deliver( window, data, GameOrigin, child );
		} );
		LinkEditorPreview( {
			PauseFrames: () => Promise.resolve(),
			ResumeFrames: () => undefined,
			CaptureAuthoredPoses: ( expectedSceneId?: string, membershipOnly?: boolean, knownMembershipRevision?: string ) => host.CaptureAuthoredPoses( expectedSceneId, membershipOnly, knownMembershipRevision ),
		}, child );
		expect( view.emitted( "previewReady" ) ).toHaveLength( 1 );
		await view.setProps( { poseRequest: { id: 4, expectedSceneId: "axes" } } );
		await vi.waitFor( () => {
			expect( view.emitted( "previewPoses" ) ).toHaveLength( 1 );
		} );
		const first = view.emitted( "previewPoses" )![0]![0] as {
			id: number; snapshot: FScenePoseSnapshot;
		};
		const saved = [
			{ Name: "Lamp" }, { Name: "Box", LocalId: "box" },
		];

		expect( first.id ).toBe( 4 );
		expect( first.snapshot.sceneId ).toBe( "axes" );
		expect( first.snapshot.entities[0]?.pose )
			.toEqual( [2, 4, 3, 0, 0, 0, 1] );
		expect( first.snapshot.entities[1] ).toMatchObject( {
			sourceIndex: 1, localEntityId: "box",
			pose: [0, 0, 0, 0, 0, 0, 1],
		} );
		const firstSnapshot = ReadLiveSnapshot( first.snapshot );
		expect( MatchLivePoses( firstSnapshot, "axes", saved ) )
			.toEqual( [
				{
					Name: "Lamp", Position: [2, 3, -4],
					Rotation: [0, 0, 0, 1],
				},
				{
					Name: "Box", Position: [0, 0, 0],
					Rotation: [0, 0, 0, 1],
				},
			] );
		harness.runtime.Context.World.FindByName( "Lamp" )!.Destroy();
		await view.setProps( { poseRequest: { id: 5 } } );
		await vi.waitFor( () => {
			expect( view.emitted( "previewPoses" ) ).toHaveLength( 2 );
		} );
		const second = view.emitted( "previewPoses" )![1]![0] as {
			id: number; snapshot: FScenePoseSnapshot;
		};

		expect( second.id ).toBe( 5 );
		expect( second.snapshot.entities ).toEqual( [{
			sourceIndex: 1, localEntityId: "box",
			pose: [0, 0, 0, 0, 0, 0, 1],
		}] );

		const lookup = vi.spyOn( harness.runtime.Context.World, "Get" );

		try {
			await view.setProps( { poseRequest: { id: 6, expectedSceneId: "other" } } );
			await vi.waitFor( () => {
				expect( view.emitted( "previewPoses" ) ).toHaveLength( 3 );
			} );
			const mismatch = view.emitted( "previewPoses" )![2]![0] as {
				id: number; snapshot: FScenePoseSnapshot;
			};
			expect( mismatch ).toEqual( {
				id: 6, snapshot: { sceneId: "axes", sceneMismatch: true, entities: [] },
			} );
			expect( lookup ).not.toHaveBeenCalled();
			expect( MatchLivePoses( ReadLiveSnapshot( mismatch.snapshot ), "axes", saved ) ).toBeNull();
		} finally {
			lookup.mockRestore();
		}
		await view.setProps( { poseRequest: { id: 7, expectedSceneId: "axes", membershipOnly: true } } );
		await vi.waitFor( () => {
			expect( view.emitted( "previewPoses" ) ).toHaveLength( 4 );
		} );
		expect( view.emitted( "previewPoses" )![3]![0] ).toEqual( {
			id: 7, snapshot: {
				sceneId: "axes", membershipOnly: true,
				entities: [{ sourceIndex: 1, localEntityId: "box" }],
			},
		} );
		await view.setProps( { poseRequest: { id: 8, expectedSceneId: "axes", membershipOnly: true, knownMembershipRevision: "" } } );
		await vi.waitFor( () => {
			expect( view.emitted( "previewPoses" ) ).toHaveLength( 5 );
		} );
		const versioned = view.emitted( "previewPoses" )![4]![0] as {
			snapshot: { membershipRevision: string };
		};
		const revision = versioned.snapshot.membershipRevision;

		expect( revision ).toEqual( expect.any( String ) );
		await view.setProps( { poseRequest: { id: 9, expectedSceneId: "axes", membershipOnly: true, knownMembershipRevision: revision } } );
		await vi.waitFor( () => {
			expect( view.emitted( "previewPoses" ) ).toHaveLength( 6 );
		} );
		expect( view.emitted( "previewPoses" )![5]![0] ).toEqual( {
			id: 9, snapshot: {
				sceneId: "axes", membershipOnly: true, membershipRevision: revision,
				membershipUnchanged: true, entities: [],
			},
		} );
		const secondSnapshot = ReadLiveSnapshot( second.snapshot );
		expect( MatchLivePoses( secondSnapshot, "axes", saved )
			?.map( ( pose ) => pose.Name ) ).toEqual( ["Box"] );
	} finally {
		view.unmount();
	}
} );
