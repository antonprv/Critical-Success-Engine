// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { PerfSamples } from "../../Engine/Diagnostics/PerfProbe";
import type {
	CameraPose,
	MeshDescriptor,
} from "../Protocol/RenderGameLogicProtocol";
import type { FlatTransform } from "../Protocol/TransformProtocol";

type Tuple3 = [number, number, number];

/**
 * What the render worker draws with: the Babylon renderer (RenderScene) or
 * CSRender (?renderer=csr, the CSRender module's CsrWorkerScene), behind the
 * same calls.
 */
export interface WorkerScene {
	readonly Perf: PerfSamples;
	readonly GpuInfo: Record<string, unknown>;
	Resize( width: number, height: number, devicePixelRatio: number ): void;
	SetClearColor( r: number, g: number, b: number ): void;
	PoseCamera( pose: CameraPose ): void;
	/** Draws as fast as the machine can (?uncapped). */
	Uncap(): void;
	/** Something new to draw. */
	Wake(): void;
	RunRenderLoop( beforeRender: () => boolean | void ): void;
}

/** The game's entities, by id, in a WorkerScene. */
export interface WorkerRegistry {
	OnGltfLoaded?: ( entityId: number ) => void;
	Spawn(
		entityId: number,
		mesh: MeshDescriptor,
		transform: FlatTransform,
		color?: Tuple3,
	): void;
	Remove( entityId: number ): void;
	SetVisible( entityId: number, visible: boolean ): void;
	SetColor( entityId: number, color: Tuple3 ): void;
	Clear(): void;
	ApplyTransformBatch( buffer: ArrayBuffer, entityCount: number ): void;
}
