// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	IScriptFastTransport, FScriptSharedAreas, IScriptSlotTransport,
} from "./Bridge.ts";
import { CopyBatch, TransformStride } from "./ScriptProtocol.ts";
import type {
	FManagedScriptHotReload,
	IScriptFastHooks,
	IScriptBackend,
} from "./ScriptRuntime.ts";
import type { FSlotAreas, CSSlotWriter } from "@cse/datastream";

declare const __DEV__: boolean;

/**
 * Where the engine serves a game's C# scripts
 * (Core/BuildTools/ScriptsWasmPlugin.ts).
 */
export const ScriptsWasmUrl = "/scripts-wasm/_framework/dotnet.js";

/** What C# offers for the shared slots (CSharp/Bridge/SharedSlots.cs). */
export interface IScriptSlotExports {
	SlotDepths(): number;
	AreaAddress( way: number, depth: number, kind: number ): number;
	AreaLength( way: number, depth: number, kind: number ): number;
	GrowArea( way: number, depth: number, kind: number, count: number ): void;
	CallSlot( depth: number ): number;
}

/** What C# offers for hook runs without commands (ScriptExports). */
export interface IScriptHookExports extends IScriptSlotExports {
	PosesAddress(): number;
	PoseCapacity(): number;
	GrowPoses( count: number ): void;
	/** Where the run's numbers go (SharedSlots.HookArgs). */
	HookArgsAddress(): number;
	/** A run with the numbers written at HookArgsAddress (none marshalled). */
	RunHookFast(): number;
	/** The results so far written in the phase slot; its version. */
	TakeResults(): number;
}

/** The numbers of a fast hook run (SharedSlots.HookArgs). */
const HookArgCount = 6;

/** In RunHookFast's answer: the pose area grew in the run (ScriptHost.cs). */
export const PosesMoved = 1 << 29;

/** Way of the phase slot (CSharp/Bridge/SharedSlots.cs). */
const PhaseWay = 2;

/**
 * Hook runs without commands: the pose area viewed as doubles (anew when
 * the memory grew or the area moved), the other results in the phase slot.
 * Where the area is, is asked only after it grew (GrowPoses, or a run that
 * says PosesMoved): each call into C# boxed its numbers, twice a hook. None
 * for a runtime built before them.
 */
export function FastHookRuns(
	heap: () => Uint8Array,
	exports: Partial<IScriptHookExports>,
): IScriptFastHooks | null {
	if ( !exports.RunHookFast ) {
		return null;
	}
	let view: Float64Array | null = null;
	let moved = true;
	let args: Float64Array | null = null;
	const phase = SharedSlot(
		heap,
		exports as IScriptSlotExports,
		PhaseWay,
		0,
	);

	return {
		Poses(): Float64Array {
			const buffer = heap().buffer;

			if ( moved || view!.buffer !== buffer ) {
				const address = exports.PosesAddress!();
				const length = exports.PoseCapacity!() * TransformStride;

				view = new Float64Array( buffer, address, length );
				moved = false;
			}
			return view!;
		},
		Grow: ( count ) => {
			exports.GrowPoses!( count );
			moved = true;
		},
		Run: ( hook, dt, elapsed, frameCount, physicsStepCount, count ) => {
			const buffer = heap().buffer;

			// the numbers in their pinned area (a view made again only when
			// the memory grew): passing them marshalled each one
			if ( args?.buffer !== buffer ) {
				args = new Float64Array(
					buffer,
					exports.HookArgsAddress!(),
					HookArgCount,
				);
			}
			args[0] = hook;
			args[1] = dt;
			args[2] = elapsed;
			args[3] = frameCount;
			args[4] = physicsStepCount;
			args[5] = count;
			const answer = exports.RunHookFast!();

			moved ||= ( answer & PosesMoved ) !== 0;
			return answer & ~PosesMoved;
		},
		TakeResults: () => {
			const areas = phase.Current();

			areas.Sync( exports.TakeResults!() );
			return areas;
		},
	};
}

/** What C# offers for the fast calls (CSharp/Bridge/SharedSlots.cs). */
export interface IScriptFastExports {
	FastAddress(): number;
	FastLength(): number;
	SlotDepths(): number;
	CallFast( depth: number ): number;
	TakeError(): string;
}

interface IManagedScriptExports
	extends IScriptSlotExports, IScriptFastExports, IScriptHookExports {
	Start( assemblyName: string ): string;
	ReadInspectorEnum?( componentId: number, fieldName: string ): string | null;
	ReadInspectorCollection?( componentId: number, fieldName: string ): string
		| null;
	CoordinateVersion?(): 1 | 2;
	LogMetadataVersion?(): number;
	HotReloadSupported?(): boolean;
	GetModuleVersionId?(): string;
	ApplyUpdate?(
		moduleVersionId: string,
		metadata: string,
		il: string,
		pdb: string
	): void;
	/** One phase in the phase slot; its version. */
	Run(): number;
}

/**
 * A phase through the phase slot: the batch copied in, C# runs it and writes
 * the results there (the slot viewed anew if it moved).
 */
export function PhaseRuns(
	heap: () => Uint8Array,
	exports: IScriptSlotExports & { Run(): number; },
): ( commands: CSSlotWriter ) => FSlotAreas {
	const phase = SharedSlot( heap, exports, PhaseWay, 0 );

	return ( commands ) => {
		const areas = phase.Current();

		CopyBatch( commands, areas );
		areas.Sync( exports.Run() );
		return areas;
	};
}

const AreaKinds = { Numbers: 0, Chars: 1, Bytes: 2 } as const;

/**
 * Calls between TypeScript and C# through memory they share: per depth of
 * nesting each way, a slot of three typed areas C# keeps pinned (numbers,
 * string units, bytes), viewed here as a Float64Array, a Uint16Array and a
 * Uint8Array of the WebAssembly heap - anew when the memory grew or a call
 * says the slot moved (its version). Nothing is copied or encoded.
 */
export function SharedSlotTransport(
	heap: () => Uint8Array,
	exports: IScriptSlotExports,
): IScriptSlotTransport {
	const depths = exports.SlotDepths();
	const slots = [ 0, 1 ].map( ( way ) => Array.from(
		{ length: depths },
		( _, depth ) => SharedSlot( heap, exports, way, depth ),
	) );

	return {
		Depths: depths,
		Areas: ( way, depth ) => slots[way]![depth]!.Current(),
		Call: ( depth ) => exports.CallSlot( depth ),
	};
}

function SharedSlot(
	heap: () => Uint8Array,
	exports: IScriptSlotExports,
	way: number,
	depth: number,
): { Current(): FScriptSharedAreas; } {
	let buffer: ArrayBufferLike | null = null;
	let version = 0;
	const view = (): void => {
		buffer = heap().buffer;
		const area = <T>(
			kind: number,
			make: ( b: ArrayBufferLike, at: number, n: number ) => T,
		): T => make(
			buffer!,
			exports.AreaAddress( way, depth, kind ),
			exports.AreaLength( way, depth, kind ),
		);

		areas.Numbers = area( 0, ( b, at, n ) => new Float64Array( b, at, n ) );
		areas.Chars = area( 1, ( b, at, n ) => new Uint16Array( b, at, n ) );
		areas.Bytes = area( 2, ( b, at, n ) => new Uint8Array( b, at, n ) );
	};
	const areas: FScriptSharedAreas = {
		Numbers: new Float64Array( 0 ),
		Chars: new Uint16Array( 0 ),
		Bytes: new Uint8Array( 0 ),
		Grow( kind, count ) {
			exports.GrowArea( way, depth, AreaKinds[kind], count );
			view();
		},
		Sync( current ) {
			if ( current !== version ) {
				version = current;
				view();
			}
		},
	};

	return {
		Current(): FScriptSharedAreas {
			if ( heap().buffer !== buffer ) {
				view();
			}
			return areas;
		},
	};
}

/**
 * The fast calls' numbers in the WebAssembly memory (C# keeps them pinned):
 * a Float64Array viewed anew when the memory has grown. None when they are not
 * 8-byte aligned (a Float64Array could not view them).
 */
export function FastCalls(
	heap: () => Uint8Array,
	exports: Partial<IScriptFastExports>,
): IScriptFastTransport | null {
	// a runtime built before the fast calls: the slots alone
	if ( !exports.FastAddress ) {
		return null;
	}
	const address = exports.FastAddress();
	const length = exports.FastLength!();
	const depths = exports.SlotDepths!();

	if ( address % 8 !== 0 ) {
		return null;
	}
	let view: Float64Array | null = null;

	return {
		View(): Float64Array {
			const buffer = heap().buffer;

			if ( view?.buffer !== buffer ) {
				view = new Float64Array( buffer, address, length * depths * 2 );
			}
			return view;
		},
		Length: length,
		Depths: depths,
		Call: ( depth ) => exports.CallFast!( depth ),
		TakeError: () => exports.TakeError!(),
	};
}

type FDotnetResourceLoader = (
	type: string,
	name: string,
	defaultUri: string,
) => Promise<Response> | undefined;

interface IDotnetBuilder {
	withEnvironmentVariable?( name: string, value: string ): IDotnetBuilder;
	create(): Promise<{
		getConfig(): { mainAssemblyName: string; };
		localHeapViewU8(): Uint8Array;
		setModuleImports( name: string, imports: object ): void;
		getAssemblyExports( assembly: string ): Promise<
			{
				CSEngine: {
					Browser: { ScriptExports: IManagedScriptExports; };
				};
			}
		>;
	}>;
}

interface IDotnetModule {
	dotnet: IDotnetBuilder & {
		withResourceLoader( loader: FDotnetResourceLoader ): IDotnetBuilder;
	};
}

/**
 * A published (Release) build ships every .wasm gzip-only, as the physics
 * does: a .wasm is fetched from its .gz and inflated here (unless the server
 * already did, with Content-Encoding). Without a .gz (a Debug build in
 * development) the .wasm itself is fetched - also when the server answers the
 * .gz with something else (a dev server's index.html fallback): the bytes
 * decide, not the status.
 */
export async function LoadGzippedWasm(
	defaultUri: string,
	get: typeof fetch = fetch,
): Promise<Response> {
	const response = await get( `${ defaultUri }.gz` );
	const received = response.ok
		? new Uint8Array( await response.arrayBuffer() )
		: new Uint8Array();
	const starts = ( ...bytes: number[] ) => bytes.every(
		( byte, i ) => received[i] === byte,
	);
	let payload: ArrayBuffer;

	if ( starts( 0x1f, 0x8b ) ) {
		payload = await new Response(
			new Blob( [received] ).stream()
				.pipeThrough( new DecompressionStream( "gzip" ) ),
		).arrayBuffer();
	}
	else if ( starts( 0x00, 0x61, 0x73, 0x6d ) ) {
		// "\0asm": the transport already inflated it
		payload = received.buffer as ArrayBuffer;
	}
	else {
		return get( defaultUri );
	}
	return new Response(
		payload,
		{ status: 200, headers: { "Content-Type": "application/wasm" } },
	);
}

/**
 * The resource loader for dotnet.js in a browser: every .wasm through
 * {@link LoadGzippedWasm}.
 */
export function WasmResourceLoader(
	_type: string,
	_name: string,
	uri: string,
): Promise<Response> | undefined {
	return uri.endsWith( ".wasm" ) ? LoadGzippedWasm( uri ) : undefined;
}

/**
 * Boots the .NET runtime of a game's scripts (its dotnet.js) and starts the
 * script host on the game's assembly.
 */
export async function LoadScriptsWasm(
	dotnetJsUrl: string = ScriptsWasmUrl,
	load: ( url: string ) => Promise<unknown> = ( url ) => (
		import( /* @vite-ignore */ url )
	),
): Promise<IScriptBackend> {
	const { dotnet } = await load( dotnetJsUrl ) as IDotnetModule;
	// in Node (a file: URL) the runtime reads its files itself
	const builder = dotnetJsUrl.startsWith( "file:" )
		? dotnet
		: dotnet.withResourceLoader( WasmResourceLoader );
	const configured = typeof __DEV__ !== "undefined" && __DEV__
		? builder.withEnvironmentVariable?.(
			"DOTNET_MODIFIABLE_ASSEMBLIES",
			"debug",
		) ?? builder
		: builder;
	const runtime = await configured.create();
	// C#'s calls of contracts implemented in TypeScript
	let serveSlot: IScriptSlotServer = {
		ServeSlot: () => {
			throw new Error(
				"C# called TypeScript before the bridge was ready",
			);
		},
	};
	// C#'s fast calls of contracts implemented in TypeScript
	let serveFast: IScriptFastServer = {
		ServeFast: () => 0,
		TakeError: () => "C# called TypeScript before the bridge was ready",
	};
	runtime.setModuleImports( "cse-bridge", {
		CallSlot: ( depth: number, version: number ) => serveSlot.ServeSlot(
			depth,
			version,
		),
		CallFast: ( depth: number ) => serveFast.ServeFast( depth ),
		TakeError: () => serveFast.TakeError(),
	} );
	const exports = ( await runtime.getAssemblyExports(
		"CSEngine.Scripting",
	) ).CSEngine.Browser.ScriptExports;
	const names = exports.Start( runtime.getConfig().mainAssemblyName );

	const moduleVersionId = exports.GetModuleVersionId?.();
	const logMetadataVersion = exports.LogMetadataVersion?.();
	const applyUpdate = exports.ApplyUpdate;
	const hotReloadSupported = exports.HotReloadSupported?.() === true
		&& !!moduleVersionId && applyUpdate !== undefined;

	return {
		CoordinateVersion: exports.CoordinateVersion?.() ?? 1,
		...( logMetadataVersion === 1 || logMetadataVersion === 2
			? { LogMetadataVersion: logMetadataVersion }
			: {} ),
		Names: names === "" ? [] : names.split( "," ),
		ReadInspectorEnum: ( componentId, fieldName ) => (
			exports.ReadInspectorEnum?.( componentId, fieldName ) ?? null
		),
		ReadInspectorCollection: ( componentId, fieldName ) => (
			exports.ReadInspectorCollection?.( componentId, fieldName ) ?? null
		),
		HotReloadSupported: hotReloadSupported,
		...( moduleVersionId === undefined
			? {}
			: { ModuleVersionId: moduleVersionId } ),
		ApplyHotReload: ( update: FManagedScriptHotReload ) => {
			if ( !hotReloadSupported
				|| !applyUpdate
				|| update.ModuleVersionId !== moduleVersionId ) {
				throw new Error(
					"The managed Hot Reload delta targets an unsupported or "
						+ "stale runtime",
				);
			}
			applyUpdate.call(
				exports,
				update.ModuleVersionId,
				update.Metadata,
				update.Il,
				update.Pdb,
			);
		},
		Run: PhaseRuns( () => runtime.localHeapViewU8(), exports ),
		Slots: SharedSlotTransport( () => runtime.localHeapViewU8(), exports ),
		ServeSlots: ( server ) => {
			serveSlot = server;
		},
		Fast: FastCalls( () => runtime.localHeapViewU8(), exports ),
		Hooks: FastHookRuns( () => runtime.localHeapViewU8(), exports ),
		ServeFast: ( server ) => {
			serveFast = server;
		},
	};
}

/** What answers C#'s calls (the bridge: ScriptBridge.ServeSlot). */
export interface IScriptSlotServer {
	ServeSlot( depth: number, version: number ): number;
}

/** What answers C#'s fast calls (the bridge: ScriptBridge.ServeFast). */
export interface IScriptFastServer {
	ServeFast( depth: number ): number;
	TakeError(): string;
}

/** @deprecated Use IScriptSlotExports. */
export type { IScriptSlotExports as SlotExports };

/** @deprecated Use IScriptHookExports. */
export type { IScriptHookExports as HookExports };

/** @deprecated Use IScriptFastExports. */
export type { IScriptFastExports as FastExports };

/** @deprecated Use IScriptSlotServer. */
export type { IScriptSlotServer as SlotServer };

/** @deprecated Use IScriptFastServer. */
export type { IScriptFastServer as FastServer };
