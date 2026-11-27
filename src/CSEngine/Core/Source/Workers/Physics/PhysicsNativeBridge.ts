// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	TBridgeView,
	IPhysicsBridgeExports,
	IWritableBridgeView,
} from "./PhysicsBridgeContract";

/** The bridge methods whose answer is a view of the browser build's memory. */
type FViewedBridgeMethod = "ChunkBuffer" | "Step" | "GetLastOverlapEvents"
	| "GetCharacterStates" | "GetStepPhases";

/**
 * The native physics (Modules/Physics/Native: PhysicsBridge compiled with
 * NativeAOT, a Node-API module) as `process.dlopen` gives it: the bridge's
 * methods by name, except that what the browser build hands out as a view of
 * its memory comes as a typed array of its own, and the SDF chunk is written
 * with ChunkWrite.
 */
export interface IPhysicsNativeModule
	extends Omit<IPhysicsBridgeExports, FViewedBridgeMethod> {
	Step( dt: number ): Float64Array<ArrayBuffer>;
	GetLastOverlapEvents(): Int32Array<ArrayBuffer>;
	GetCharacterStates(): Float64Array<ArrayBuffer>;
	GetStepPhases(): Float64Array<ArrayBuffer>;
	/**
	 * The array the module writes each query's answer into (made once: the
	 * module keeps writing into the first one asked for).
	 */
	QueryResult(): Float64Array<ArrayBuffer>;
	/** The browser's ChunkBuffer( bytes ).set( source, offset ). */
	ChunkWrite( bytes: number, source: Uint8Array, offset: number ): void;
}

/**
 * A view handed out again and again: the array the module answered with,
 * until it is read (a view is read at once and disposed, so one per method
 * is enough - nothing is made per call).
 */
function Views<T extends Float64Array<ArrayBuffer> | Int32Array<ArrayBuffer>>():
( array: T ) => TBridgeView<T> {
	let current: T | null = null;
	const view: TBridgeView<T> = {
		get length(): number {
			return current?.length ?? 0;
		},
		slice: () => current!,
		dispose: () => {
			current = null;
		},
	};

	return ( array ) => {
		current = array;
		return view;
	};
}

/** The native module with the surface PhysicsWorld works with. */
export function NativeBridge(
	native: IPhysicsNativeModule,
): IPhysicsBridgeExports {
	const step = Views<Float64Array<ArrayBuffer>>();
	const events = Views<Int32Array<ArrayBuffer>>();
	const characters = Views<Float64Array<ArrayBuffer>>();
	const phases = Views<Float64Array<ArrayBuffer>>();
	let chunkBytes = 0;
	let query: Float64Array | null = null;
	const chunk: IWritableBridgeView = {
		get length(): number {
			return chunkBytes;
		},
		set: ( source, offset = 0 ) => native.ChunkWrite(
			chunkBytes,
			source,
			offset,
		),
		dispose: () => undefined,
	};

	return {
		...native,
		Step: ( dt ) => step( native.Step( dt ) ),
		GetLastOverlapEvents: () => events( native.GetLastOverlapEvents() ),
		GetCharacterStates: () => characters( native.GetCharacterStates() ),
		GetStepPhases: () => phases( native.GetStepPhases() ),
		QueryResult: () => ( query ??= native.QueryResult() ),
		ChunkBuffer: ( bytes ) => {
			chunkBytes = bytes;
			return chunk;
		},
	};
}

/**
 * Loads the native physics library (a desktop build: Node, Electron's utility
 * process) and gives its bridge.
 */
export function LoadNativePhysics(
	path: string,
	dlopen: ( module: { exports: unknown; }, path: string ) => void
		= ( module, file ) => NodeProcess().dlopen( module, file ),
): IPhysicsBridgeExports {
	const module = { exports: {} };

	dlopen( module, path );
	return NativeBridge( module.exports as IPhysicsNativeModule );
}

/** Node's process (the engine's sources are typed for the browser). */
export function NodeProcess(): {
	dlopen( module: { exports: unknown; }, path: string ): void;
	argv: string[];
	parentPort?: unknown;
} {
	return ( globalThis as unknown as {
		process: ReturnType<typeof NodeProcess>;
	} ).process;
}

/** @deprecated Use IPhysicsNativeModule. */
export type { IPhysicsNativeModule as PhysicsNativeModule };
