// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EScriptHook, type FScriptPhaseInfo } from "@cse/scripting";
import { expect, it, vi } from "vitest";
import { PerfSamples } from "../Source/Engine/Diagnostics/PerfProbe";
import { CreateGameScriptHooks } from "../Source/Engine/Runtime/GameScriptHooks";

it( "reuses the script phase and supplies input only to InputUpdate", () => {
	const takeInput = vi.fn();
	const runHook = vi.fn<
		( hook: EScriptHook, dt: number, phase: FScriptPhaseInfo ) => void
	>();
	const time = { Elapsed: 1, FrameCount: 2, PhysicsStepCount: 3 };
	const perf = new PerfSamples();
	let attached = false;
	const run = CreateGameScriptHooks(
		() => attached ? { RunHook: runHook } : null,
		() => time, takeInput, () => perf,
	);

	run( EScriptHook.PhysicsUpdate, 0.25 );
	expect( runHook ).not.toHaveBeenCalled();
	attached = true;
	run( EScriptHook.InputUpdate, 0.5 );
	expect( runHook ).toHaveBeenCalledWith(
		EScriptHook.InputUpdate, 0.5, { ...time, Input: takeInput },
	);
	const phase = runHook.mock.calls[0]![2];
	time.FrameCount++;
	run( EScriptHook.PhysicsUpdate, 0.25 );
	expect( runHook.mock.calls[1]![2] ).toBe( phase );
	expect( phase ).toEqual( { ...time, Input: undefined } );
	expect( takeInput ).not.toHaveBeenCalled();
} );
