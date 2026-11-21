// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { GameLogicMsg, PhysicsMsg } from "../Source/Workers/Common/CommonEnums";
import { FramePause } from "../Source/Workers/OrchestratorUtils/FramePause";

class FakeWorker extends EventTarget {
	public readonly messages: unknown[] = [];

	public postMessage( message: unknown ): void {
		this.messages.push( message );
	}

	public Reply( token: number ): void {
		this.dispatchEvent( new MessageEvent( "message", {
			data: { type: "frame-pause-ready", token },
		} ) );
	}
}

it(
	"waits for the matching barrier, cancels and ignores late replies",
	async () => {
		const logic = new FakeWorker();
		const physics = new FakeWorker();
		const control = new FramePause(
			logic as unknown as Worker,
			physics as unknown as Worker,
		);
		const first = control.Pause();

		expect( control.Pause() ).toBe( first );
		expect( logic.messages ).toEqual( [
			{ type: GameLogicMsg.AwaitPhysicsPause, token: 1 },
		] );
		expect( physics.messages ).toEqual( [
			{ type: PhysicsMsg.SetRunning, running: false, pauseToken: 1 },
		] );
		const cancelled = expect( first ).rejects.toThrow( "cancelled" );

		control.Resume();
		await cancelled;
		const second = control.Pause();
		let resolved = false;

		void second.then( () => {
			resolved = true;
		} );
		logic.Reply( 1 );
		await Promise.resolve();
		expect( resolved ).toBe( false );
		logic.Reply( 2 );
		await second;
		expect( resolved ).toBe( true );
		control.Resume();
		expect( logic.messages.at( -1 ) ).toEqual( {
			type: GameLogicMsg.SetFrameUpdatesPaused, paused: false,
		} );
		expect( physics.messages.at( -1 ) ).toEqual( {
			type: PhysicsMsg.SetRunning, running: true,
		} );
		control.Dispose();
	},
);

it(
	"supports no physics and rejects a pending request on disposal",
	async () => {
		const logic = new FakeWorker();
		const control = new FramePause( logic as unknown as Worker, null );
		const first = control.Pause();

		logic.Reply( 1 );
		await first;
		control.Resume();
		const pending = control.Pause();
		const closed = expect( pending ).rejects.toThrow( "closed" );

		control.Dispose();
		await closed;
		logic.Reply( 2 );
		await expect( control.Pause() ).rejects.toThrow( "closed" );
	},
);
