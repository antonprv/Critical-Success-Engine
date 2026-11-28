// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSPerfSamples } from "../../Engine/Diagnostics/PerfProbe";
import type {
	FCameraPose,
	FMeshDescriptor,
	FProbeLightingSource,
} from "../Protocol/RenderGameLogicProtocol";
import type { FFlatTransform } from "../Protocol/TransformProtocol";
import type { CSPhysicsSnapshotWindow } from "./PhysicsSnapshotWindow";

type FTuple3 = [number, number, number];

/**
 * What the render worker draws with (the CSRender module's CsrWorkerScene),
 * behind these calls.
 */
export interface IWorkerScene {
	readonly Perf: CSPerfSamples;
	readonly GpuInfo: Record<string, unknown>;
	Resize( width: number, height: number, devicePixelRatio: number ): void;
	SetProbeLighting?( source?: FProbeLightingSource ): void;
	SetClearColor( r: number, g: number, b: number ): void;
	/** Camera pose in Blender world axes. */
	PoseCamera( pose: FCameraPose ): void;
	/** r.VSync 0: t.MaxFPS, not the display. */
	Uncap(): void;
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
	/**
	 * Work for a later turn of the frame loop (SDF chunk builds included),
	 * a few at a time so one message cannot hold the frame.
	 */
	Post( task: () => void ): void;
	/** Loading prepares queued work without drawing the world. */
	SetLoading?( loading: boolean ): void;
	/** Runs up to `budget` posted tasks. True when some remain. */
	Drain( budget: number ): boolean;
	/** Compiles a mesh's shaders for this scene, without drawing it. */
	Compile( mesh: unknown ): Promise<void>;
	/** Compiles the current scene's actual draw variants after queued materials. */
	Warm(): Promise<void>;
	RunRenderLoop(
		beforeRender: () => boolean | void, afterRender?: () => void,
	): void;
}

/** The game's entities, by id, in a WorkerScene. */
export interface IWorkerRegistry {
	LoadModelCollisionPoints( url: string ): Promise<number[]>;
	OnGltfLoaded?: ( entityId: number ) => void;
	/** Queue asynchronous scene mutations with the backend's FIFO work. */
	Dispatch?: ( run: () => void ) => void;
	readonly PhysicsPoseResources?: Record<string, number>;
	BindPhysicsPoses( records: Float64Array, count: number ): void;
	ApplyPhysicsPoses(
		snapshots: CSPhysicsSnapshotWindow, frameId: number, epoch: number,
		logicalStep: number, rawStep: number,
	): void;
	Spawn(
		entityId: number,
		mesh: FMeshDescriptor,
		transform: FFlatTransform,
		color?: FTuple3,
		/**
		 * Its pose slot: what frames name it by (none: not posed by frames).
		 */
		slot?: number,
	): void;
	Remove( entityId: number ): void;
	SetVisible( entityId: number, visible: boolean ): void;
	SetColor( entityId: number, color: FTuple3 ): void;
	Clear(): void;
	/** Blender-world poses (TRANSFORM_STRIDE doubles each, by slot), in place. */
	ApplyTransformBatch( frame: Float64Array, entityCount: number ): void;
}

/** @deprecated Use IWorkerScene. */
export type { IWorkerScene as WorkerScene };

/** @deprecated Use IWorkerRegistry. */
export type { IWorkerRegistry as WorkerRegistry };
