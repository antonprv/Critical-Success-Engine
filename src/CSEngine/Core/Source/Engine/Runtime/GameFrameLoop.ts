// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Crossings } from "@cse/datastream";
import { FMath } from "@cse/fastmath";
import { EScriptHook } from "@cse/scripting";
import { CSPlayerLoop } from "@cse/task";
import { CSLogger } from "../../Logging/Logger";
import type { IEngineContext } from "../Core/EngineContext";
import type { CSPerfSamples } from "../Diagnostics/PerfProbe";
import { Trace } from "../Diagnostics/Trace";
import { EmptyFrame } from "../Services/RenderService";
import type { CSGameFramePause } from "./GameFramePause";
import type { CSGamePhysicsSteps } from "./GamePhysicsSteps";
import type { CSGameRenderFrames } from "./GameRenderFrames";

/** How far behind the newest physics step frames are drawn (steps). */
const RenderLagSteps = 1.5;

/** Advances game time and fulfills each render worker frame request. */
export class CSGameFrameLoop {
	private _lastFrameMs: number | null = null;

	public constructor(
		private readonly _context: IEngineContext,
		private readonly _perf: CSPerfSamples,
		private readonly _framePause: CSGameFramePause,
		private readonly _physicsSteps: CSGamePhysicsSteps,
		private readonly _renderFrames: CSGameRenderFrames,
		private readonly _runScripts: ( hook: EScriptHook, dt: number ) => void,
	) {
	}

	public ResetClock(): void {
		this._lastFrameMs = null;
	}

	public OnFrameRequest( frameId: number, physicsEpoch?: number ): void {
		if ( this._context.Scenes.IsMenuOnly ) {
			this._lastFrameMs = null;
			this._context.Render.PostFrame( frameId, 0, EmptyFrame, null );
			return;
		}

		const begin = this._perf.Begin();

		if ( Trace.Recording ) {
			Trace.Counter( "frame.logic", frameId, begin );
			Trace.Counter(
				"frame.loading", this._context.Scenes.IsLoading ? 1 : 0, begin,
			);
		}

		try {
			this.RunFrameInternal( frameId, physicsEpoch );
		} catch ( error ) {
			// Every request MUST be answered: the render worker stops asking
			// once two are outstanding, so a single exception here would
			// otherwise freeze the picture for good. Scripts are already
			// guarded individually (EntityWorld.Run); this catches engine-level
			// failures (e.g. a camera that throws in GetPose).
			CSLogger.LogException( error, "[GameLogicRuntime] frame failed:" );
			this._context.Render.PostFrame( frameId, 0, EmptyFrame, null );
		}
		this._perf.End( "logic", begin );
	}

	private RunFrameInternal( frameId: number, physicsEpoch?: number ): void {
		const now = performance.now();

		if ( this._context.Scenes.IsLoading ) {
			// The world is being rebuilt: keep the render worker's request
			// accounting balanced with an empty frame. The SDF worker meshes
			// the new scene's start meanwhile (the scene waits for it).
			this._context.Sdf.TickLoading();
			this._context.Render.PostFrame(
				frameId, 0, EmptyFrame, null, null, 0,
				undefined, undefined, true,
			);
			this._lastFrameMs = now;
			return;
		}

		if ( this._framePause.Paused ) {
			this._context.Time.Delta = 0;
			this._lastFrameMs = now;
			this.PostFrameInternal( frameId, physicsEpoch );
			this._context.Input.EndFrame();
			return;
		}

		const dt = this._lastFrameMs === null
			? 0
			: FMath.Min( 0.1, ( now - this._lastFrameMs ) / 1000 );
		this._lastFrameMs = now;

		this._context.Time.Delta = dt;
		this._context.Time.Elapsed += dt;
		this._context.Time.FrameCount++;
		// frame waits (Task.NextFrame, Task.Delay in game time) complete here
		CSPlayerLoop.Default.Tick( dt );
		this._context.Time.RenderStep = this.RenderStepAtInternal( dt );

		this._context.World.FlushLifecycle();
		this._context.World.RunInputUpdate( this._context.Input, dt );
		this._runScripts( EScriptHook.InputUpdate, dt );
		this._context.World.RunUpdate( dt );
		this._runScripts( EScriptHook.Update, dt );
		this._context.World.RunUiUpdate( this._context.Ui, dt );
		this._runScripts( EScriptHook.UIUpdate, dt );
		this._context.Stream.Flush();
		this._context.World.FlushDestroyed();

		this._context.Ui.Flush( now );
		this._context.Physics.Flush();

		this.PostFrameInternal( frameId, physicsEpoch );
		this._context.Input.EndFrame();
		this.CountCrossingsInternal();
	}

	/**
	 * What crossed the thread's boundaries since the last frame (C# calls
	 * and hook runs, stream batches): samples for the perf stand.
	 */
	private CountCrossingsInternal(): void {
		this._perf.Add( "crossings", Crossings.Count - this._crossed[0]! );
		this._perf.Add( "crossingBytes", Crossings.Bytes - this._crossed[1]! );
		this._crossed[0] = Crossings.Count;
		this._crossed[1] = Crossings.Bytes;
	}

	/** The crossings' count and bytes at the last frame. */
	private readonly _crossed = new Float64Array( 2 );

	/**
	 * The step time to draw at: a step and a half behind the newest step
	 * (frames between two steps have both; a step late or two at once - the
	 * physics worker catches up in bursts - don't show). It only goes
	 * forward: faster while behind that lag, slower while ahead (a physics
	 * that can't keep up), at once only when far behind (a stall, the first
	 * frames).
	 */
	private RenderStepAtInternal( dt: number ): number {
		const latest = this._context.Time.PhysicsStepCount;
		const at = this._context.Time.RenderStep;
		const behind = latest - RenderLagSteps - at;

		if ( behind > 8 ) {
			return latest - RenderLagSteps;
		}

		const rate = FMath.Clamp( 1 + behind * 0.5, 0.1, 3 );

		return FMath.Min(
			at + dt / this._context.Time.FixedDelta * rate, latest,
		);
	}

	private PostFrameInternal( frameId: number, physicsEpoch?: number ): void {
		const at = this._context.Time.RenderStep;
		const rawAt = physicsEpoch === undefined
			? null : this._physicsSteps.ToRaw( physicsEpoch, at );
		const sdfEpoch = this._physicsSteps.SdfEpoch;
		const sdfAt = this._physicsSteps.ToRaw( sdfEpoch, at );

		this._renderFrames.PostFrame(
			frameId, at, physicsEpoch, rawAt, sdfEpoch, sdfAt,
			this._framePause.Paused,
		);
	}
}

/** @deprecated Use CSGameFrameLoop. */
export { CSGameFrameLoop as GameFrameLoop };
