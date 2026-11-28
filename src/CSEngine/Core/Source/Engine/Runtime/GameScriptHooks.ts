// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	EScriptHook,
	type FScriptInputSnapshot,
	type FScriptPhaseInfo,
	type CSScriptRuntime,
} from "@cse/scripting";
import type { FTimeInfo } from "../Core/EngineContext";
import type { CSPerfSamples } from "../Diagnostics/PerfProbe";

/** Invokes C# hooks with one reused phase and a lazy input snapshot. */
export function CreateGameScriptHooks(
	runtime: () => Pick<CSScriptRuntime, "RunHook"> | null,
	time: () => Pick<FTimeInfo, "Elapsed" | "FrameCount" | "PhysicsStepCount">,
	takeInput: () => FScriptInputSnapshot, perf: () => CSPerfSamples,
): ( hook: EScriptHook, dt: number ) => void {
	const phase: FScriptPhaseInfo = {
		Elapsed: 0,
		FrameCount: 0,
		PhysicsStepCount: 0,
	};

	return ( hook, dt ) => {
		const scripts = runtime();

		if ( !scripts ) {
			return;
		}
		const samples = perf();
		const begin = samples.Begin();
		const clock = time();

		phase.Elapsed = clock.Elapsed;
		phase.FrameCount = clock.FrameCount;
		phase.PhysicsStepCount = clock.PhysicsStepCount;
		phase.Input = hook === EScriptHook.InputUpdate ? takeInput : undefined;
		scripts.RunHook( hook, dt, phase );
		samples.End( "csharp", begin );
	};
}
