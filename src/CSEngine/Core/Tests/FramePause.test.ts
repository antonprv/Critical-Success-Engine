// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import * as DevConsoleBridgeApi from "../Source/Workers/OrchestratorUtils/DevConsoleBridge";
import * as DomInputBridgeApi from "../Source/Workers/OrchestratorUtils/DomInputBridge";
import * as FramePauseApi from "../Source/Workers/OrchestratorUtils/FramePause";
import { expect, it, vi } from "vitest";
import { EGameLogicMsg, EPhysicsMsg } from "../Source/Workers/Common/CommonEnums";
import { CSFramePause } from "../Source/Workers/OrchestratorUtils/FramePause";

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
		const onPaused = vi.fn();
		const control = new CSFramePause(
			logic as unknown as Worker,
			physics as unknown as Worker,
			onPaused,
		);
		const first = control.Pause();

		expect( control.Pause() ).toBe( first );
		expect( logic.messages ).toEqual( [
			{ type: EGameLogicMsg.AwaitPhysicsPause, token: 1 },
		] );
		expect( physics.messages ).toEqual( [
			{ type: EPhysicsMsg.SetRunning, running: false, pauseToken: 1 },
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
		expect( onPaused ).not.toHaveBeenCalled();
		logic.Reply( 2 );
		await second;
		expect( resolved ).toBe( true );
		expect( onPaused.mock.calls ).toEqual( [[true]] );
		control.Resume();
		expect( onPaused.mock.calls ).toEqual( [[true], [false]] );
		expect( logic.messages.at( -1 ) ).toEqual( {
			type: EGameLogicMsg.SetFrameUpdatesPaused, paused: false,
		} );
		expect( physics.messages.at( -1 ) ).toEqual( {
			type: EPhysicsMsg.SetRunning, running: true,
		} );
		control.Dispose();
	},
);

it(
	"supports no physics and rejects a pending request on disposal",
	async () => {
		const logic = new FakeWorker();
		const control = new CSFramePause( logic as unknown as Worker, null );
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


it(
	"times out, resumes both workers and ignores a late acknowledgement",
	async () => {
		vi.useFakeTimers();
		try {
			const logic = new FakeWorker();
			const physics = new FakeWorker();
			const control = new CSFramePause(
				logic as unknown as Worker, physics as unknown as Worker,
			);
			const first = control.Pause();
			const rejected = expect( first ).rejects.toThrow( "timed out" );

			await vi.advanceTimersByTimeAsync( 10000 );
			await rejected;
			expect( logic.messages.at( -1 ) ).toEqual( {
				type: EGameLogicMsg.SetFrameUpdatesPaused, paused: false,
			} );
			expect( physics.messages.at( -1 ) ).toEqual( {
				type: EPhysicsMsg.SetRunning, running: true,
			} );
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
			control.Dispose();
			expect( vi.getTimerCount() ).toBe( 0 );
		} finally {
			vi.useRealTimers();
		}
	},
);


it( "clears the pending timer when cancelled or disposed", async () => {
	vi.useFakeTimers();
	try {
		const logic = new FakeWorker();
		const control = new CSFramePause( logic as unknown as Worker, null );
		const cancelled = expect( control.Pause() ).rejects
			.toThrow( "cancelled" );

		control.Resume();
		await cancelled;
		expect( vi.getTimerCount() ).toBe( 0 );
		const closed = expect( control.Pause() ).rejects.toThrow( "closed" );

		control.Dispose();
		await closed;
		expect( vi.getTimerCount() ).toBe( 0 );
	} finally {
		vi.useRealTimers();
	}
} );

it( "tries to resume physics if sending to logic fails", async () => {
	vi.useFakeTimers();
	try {
		const logic = new FakeWorker();
		const physics = new FakeWorker();
		const control = new CSFramePause(
			logic as unknown as Worker, physics as unknown as Worker,
		);
		vi.spyOn( logic, "postMessage" ).mockImplementation( () => {
			throw new Error( "logic unavailable" );
		} );
		await expect( control.Pause() ).rejects.toThrow( "logic unavailable" );
		expect( physics.messages ).toEqual( [ {
			type: EPhysicsMsg.SetRunning, running: true,
		} ] );
		expect( vi.getTimerCount() ).toBe( 0 );
		control.Dispose();
	} finally {
		vi.useRealTimers();
	}
} );


it( "attempts physics resume even when logic resume fails", async () => {
	const logic = new FakeWorker();
	const physics = new FakeWorker();
	const control = new CSFramePause(
		logic as unknown as Worker, physics as unknown as Worker,
	);
	const paused = control.Pause();

	logic.Reply( 1 );
	await paused;
	vi.spyOn( logic, "postMessage" ).mockImplementation( () => {
		throw new Error( "logic unavailable" );
	} );
	expect( () => control.Resume() ).toThrow( "logic unavailable" );
	expect( physics.messages.at( -1 ) ).toEqual( {
		type: EPhysicsMsg.SetRunning, running: true,
	} );
	control.Dispose();
} );

it( "keeps committed pauses and closed controls idempotent", async () => {
	const logic = new FakeWorker();
	const physics = new FakeWorker();
	const onPaused = vi.fn();
	const control = new CSFramePause(
		logic as unknown as Worker,
		physics as unknown as Worker,
		onPaused,
	);
	const removeListener = vi.spyOn( logic, "removeEventListener" );
	control.Resume();
	expect( logic.messages ).toEqual( [] );
	const paused = control.Pause();
	logic.Reply( 1 );
	await paused;
	await control.Pause();
	expect( logic.messages )
		.toEqual( [{ type: EGameLogicMsg.AwaitPhysicsPause, token: 1 }] );
	expect( onPaused ).toHaveBeenCalledExactlyOnceWith( true );
	control.Dispose();
	control.Dispose();
	control.Resume();
	expect( removeListener ).toHaveBeenCalledOnce();
	expect( physics.messages )
		.toEqual(
			[{ type: EPhysicsMsg.SetRunning, running: false, pauseToken: 1 }],
		);
} );

it(
	"preserves the first resume failure while attempting both transports",
	async () => {
		const logic = new FakeWorker();
		const physics = new FakeWorker();
		const control = new CSFramePause(
			logic as unknown as Worker,
			physics as unknown as Worker,
		);
		const sendLogic = vi.spyOn( logic, "postMessage" );
		const sendPhysics = vi.spyOn( physics, "postMessage" );

		try {
			sendPhysics.mockImplementationOnce(
				() => {
					throw "transport unavailable";
				},
			);
			await expect( control.Pause() ).rejects
				.toThrow( "transport unavailable" );
			for ( const token of [2, 3] ) {
				const paused = control.Pause();
				logic.Reply( token );
				await paused;
				if ( token === 3 ) {
					sendLogic.mockImplementationOnce(
						() => {
							throw new Error( "logic unavailable" );
						},
					);
				}
				sendPhysics.mockImplementationOnce(
					() => {
						throw new Error( "physics unavailable" );
					},
				);
				expect( () => control.Resume() )
					.toThrow(
						token === 2
							? "physics unavailable"
							: "logic unavailable",
					);
				expect( sendLogic )
					.toHaveBeenLastCalledWith(
						{
							type: EGameLogicMsg.SetFrameUpdatesPaused,
							paused: false,
						},
					);
				expect( sendPhysics )
					.toHaveBeenLastCalledWith(
						{ type: EPhysicsMsg.SetRunning, running: true },
					);
			}
		} finally {
			control.Dispose();
		}
	},
);

it(
	"ignores a retired timeout even while a newer pause is pending",
	async () => {
		vi.useFakeTimers();
		const timers = vi.spyOn( globalThis, "setTimeout" );
		const logic = new FakeWorker();
		const control = new CSFramePause( logic as unknown as Worker, null );

		try {
			const first = control.Pause();
			const timeout = timers.mock.lastCall?.[0];
			expect( typeof timeout ).toBe( "function" );
			control.Resume();
			await expect( first ).rejects.toThrow( "cancelled" );
			const second = control.Pause();
			const messages = logic.messages.slice();

			if ( typeof timeout === "function" ) {
				timeout();
			}
			expect( logic.messages ).toEqual( messages );
			logic.Reply( 2 );
			await second;
			expect( vi.getTimerCount() ).toBe( 0 );
		} finally {
			control.Dispose();
			timers.mockRestore();
			vi.useRealTimers();
		}
	},
);

it( "keeps legacy orchestrator exports on the same constructors", () => {
	expect( DevConsoleBridgeApi.DevConsoleBridge )
		.toBe( DevConsoleBridgeApi.CSDevConsoleBridge );
	expect( DomInputBridgeApi.DomInputBridge )
		.toBe( DomInputBridgeApi.CSDomInputBridge );
	expect( FramePauseApi.FramePause )
		.toBe( FramePauseApi.CSFramePause );
} );

it( "delivers an outstanding pause when the physics worker starts", async () => {
	const logic = new FakeWorker();
	const physics = new FakeWorker();
	let endpoint: Worker | null = null;
	const control = new CSFramePause(
		logic as unknown as Worker, () => endpoint,
	);
	const paused = control.Pause();
	expect( physics.messages ).toEqual( [] );
	endpoint = physics as unknown as Worker;
	control.PhysicsStarted();
	expect( physics.messages ).toEqual( [
		{ type: EPhysicsMsg.SetRunning, running: false, pauseToken: 1 },
	] );
	logic.Reply( 1 );
	await paused;
	control.PhysicsStarted();
	expect( physics.messages ).toHaveLength( 1 );
	control.Dispose();
} );
