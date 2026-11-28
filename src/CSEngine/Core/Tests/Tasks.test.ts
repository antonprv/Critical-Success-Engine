// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { CSPlayerLoop, CSTask, ETaskStatus } from "@cse/task";
import { CreateRegistry, Harness } from "./Harness";
import { CSSyncTracker, WithTimeout } from "../Source/Engine/Core/SyncTracker";
import { ERenderMsg } from "../Source/Workers/Common/CommonEnums";

describe( "the engine's tasks", () => {
	it( "a sync marker is a task, done when its token comes back", () => {
		const tracker = new CSSyncTracker();
		const sent: number[] = [];
		const done = tracker.Begin( ( token ) => sent.push( token ) );
		expect( done.IsCompleted ).toBe( false );
		tracker.Acknowledge( sent[0]! );
		expect( done.Status ).toBe( ETaskStatus.Succeeded );
		tracker.Acknowledge( 999 ); // an unknown token: nothing
	} );

	it(
		"WithTimeout: true when the task succeeds in time, false when it fails "
			+ "or takes too long",
		async () => {
			vi.useFakeTimers();
			expect( await WithTimeout( CSTask.CompletedTask, 100 ) )
				.toBe( true );
			const failed = WithTimeout(
				CSTask.FromError( new Error( "x" ) ),
				100,
			);
			const never = WithTimeout( new CSTask(), 100 );
			vi.advanceTimersByTime( 100 );
			expect( await failed ).toBe( false );
			expect( await never ).toBe( false );
			vi.useRealTimers();
		},
	);

	it(
		"the game's frames tick the player loop: Task.NextFrame completes on "
			+ "the next frame",
		async () => {
			const harness = new Harness( CreateRegistry() );
			await harness.BootToScene();
			const next = CSTask.NextFrame();
			const before = CSPlayerLoop.Default.Frame;
			harness.render.Receive(
				{ type: ERenderMsg.FrameRequest, frameId: 1 },
			);
			expect( CSPlayerLoop.Default.Frame ).toBe( before + 1 );
			expect( next.IsCompleted ).toBe( true );
		},
	);
} );
