// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { PerfSamples } from "../../Engine/Diagnostics/PerfProbe";
import type {
	CameraPose,
	MeshDescriptor,
} from "../Protocol/RenderGameLogicProtocol";
import type { FlatTransform } from "../Protocol/TransformProtocol";
import type { UncappedPacing } from "../Protocol/RenderProtocol";
import type { PhysicsSnapshotWindow } from "./PhysicsSnapshotWindow";

type Tuple3 = [number, number, number];

/**
 * What the render worker draws with (the CSRender module's CsrWorkerScene),
 * behind these calls.
 */
export interface WorkerScene {
	readonly Perf: PerfSamples;
	readonly GpuInfo: Record<string, unknown>;
	Resize( width: number, height: number, devicePixelRatio: number ): void;
	SetClearColor( r: number, g: number, b: number ): void;
	PoseCamera( pose: CameraPose ): void;
	/** Worker-scheduled frames (?uncapped), with an explicit policy. */
	Uncap( pacing?: UncappedPacing ): void;
	/**
	 * The policy r.VSync 0 will use. Stored even while the display clock is
	 * still running, so unlocking does not fall back to the measuring loop.
	 */
	RememberPacing( pacing: UncappedPacing ): void;
	/** The console's r.VSync and t.MaxFPS (0: no limit), at once. */
	SetFrameLimit( vsync: boolean, maxFps: number ): void;
	/**
	 * The console's r.GpuTime: the GPU's time of each frame in the trace ("gpu"
	 * spans).
	 */
	MeasureGpu( on: boolean ): void;
	/** What the GPU holds: counts and bytes (the profiler's gauges). */
	readonly Resources: Record<string, number>;
	/** Something new to draw. */
	Wake(): void;
	RunRenderLoop(
		beforeRender: () => boolean | void, afterRender?: () => void,
		service?: () => void,
	): void;
}

/** The game's entities, by id, in a WorkerScene. */
export interface WorkerRegistry {
	OnGltfLoaded?: ( entityId: number ) => void;
	/** Queue asynchronous scene mutations with the backend's FIFO work. */
	Dispatch?: ( run: () => void ) => void;
	readonly PhysicsPoseResources?: Record<string, number>;
	BindPhysicsPoses( records: Float64Array, count: number ): void;
	ApplyPhysicsPoses(
		snapshots: PhysicsSnapshotWindow, frameId: number, epoch: number,
		logicalStep: number, rawStep: number,
	): void;
	Spawn(
		entityId: number,
		mesh: MeshDescriptor,
		transform: FlatTransform,
		color?: Tuple3,
		/**
		 * Its pose slot: what frames name it by (none: not posed by frames).
		 */
		slot?: number,
	): void;
	Remove( entityId: number ): void;
	SetVisible( entityId: number, visible: boolean ): void;
	SetColor( entityId: number, color: Tuple3 ): void;
	Clear(): void;
	/** A frame's poses (TRANSFORM_STRIDE doubles each, by slot), in place. */
	ApplyTransformBatch( frame: Float64Array, entityCount: number ): void;
}
