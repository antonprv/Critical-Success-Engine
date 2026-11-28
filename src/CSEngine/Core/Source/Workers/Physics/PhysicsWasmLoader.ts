// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSLogger } from "../../Logging/Logger";
import {
	WasmBridge,
	type IDotnetRuntimeApi,
	type IPhysicsBridgeExports,
} from "./PhysicsBridgeContract";

/**
 * The module dotnet.js validates to decide whether the host has WebAssembly
 * SIMD (an i32x4.splat): the same bytes, so the choice of build and the
 * runtime's own check never disagree.
 */
const SimdProbe = new Uint8Array( [
	0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1,
	13, 0, 65, 1, 253, 15, 65, 2, 253, 15, 253, 128, 2, 11,
] );

/** Whether this host runs WebAssembly SIMD (the main physics build needs). */
export function SupportsWasmSimd(
	wasm: Pick<typeof WebAssembly, "validate"> | undefined
		= globalThis.WebAssembly,
): boolean {
	return wasm?.validate( SimdProbe ) ?? false;
}

/**
 * Boots the .NET wasm runtime in the worker and returns the PhysicsBridge
 * exports.
 */
export class CSPhysicsWasmLoader {
	private readonly _dotnetJsUrl: string;

	public constructor( dotnetJsUrl: string = CSPhysicsWasmLoader.DefaultUrlInternal() ) {
		this._dotnetJsUrl = dotnetJsUrl;
	}

	/**
	 * Where the runtime is: the dev server serves it at the root; in a built
	 * site the worker is <site>/assets/<name>.js and the runtime
	 * <site>/physics-wasm, so the site can sit under any path (a relative
	 * base). A host without WebAssembly SIMD gets the fallback build
	 * (physics-wasm-nosimd): the main one is SIMD-only and would not start.
	 */
	private static DefaultUrlInternal(): string {
		const dev = typeof __DEV__ !== "undefined" && __DEV__;
		const folder = SupportsWasmSimd()
			? "physics-wasm"
			: "physics-wasm-nosimd";

		return dev
			|| typeof self === "undefined"
			|| !self.location?.href.includes( "/assets/" )
			? `/${ folder }/_framework/dotnet.js`
			: new URL(
				`../${ folder }/_framework/dotnet.js`,
				self.location.href,
			).href;
	}

	/** Boots dotnet.js and resolves the PhysicsBridge's [JSExport] surface. */
	public async Load(): Promise<IPhysicsBridgeExports> {
		// A non-literal specifier is used on purpose: it's not one of this
		// repo's own TS modules, so neither tsc nor the bundler should try to
		// statically resolve/type it - Vite leaves a genuinely dynamic
		// `import(someVariable)` (marked @vite-ignore) as a runtime browser
		// import.
		const {
			dotnet,
		} = ( await import( /* @vite-ignore */ this._dotnetJsUrl ) ) as {
			dotnet: {
				withResourceLoader(
					loader: (
						type: string,
						name: string,
						defaultUri: string,
						integrity: string,
						behavior: string,
					) => string | Promise<Response | undefined> | undefined
				): { create(): Promise<IDotnetRuntimeApi>; };
			};
		};

		const runtime = await dotnet
			.withResourceLoader( this.LoadGzippedWasmAssetInternal )
			.create();
		const config = runtime.getConfig();
		const exports = await runtime.getAssemblyExports(
			config.mainAssemblyName,
		);

		return WasmBridge(
			exports.Physics.Wasm.PhysicsBridge,
			() => runtime.localHeapViewF64(),
		);
	}

	/**
	 * Every .wasm under _framework/ is published gzip-only, so .wasm requests
	 * are served from their `.gz` sibling. Some servers (Vite's dev server)
	 * send that file with `Content-Encoding: gzip` and the browser already
	 * inflates it, so the gzip magic bytes decide whether to decompress here.
	 */
	private LoadGzippedWasmAssetInternal(
		type: string,
		name: string,
		defaultUri: string,
	): Promise<Response | undefined> | undefined {
		if ( !defaultUri.endsWith( ".wasm" ) ) {
			// not a wasm asset - let dotnet.js load it normally
			return undefined;
		}

		return ( async () => {
			const gzipUri = `${ defaultUri }.gz`;
			const gzipResponse = await fetch( gzipUri );

			if ( !gzipResponse.ok ) {
				throw new Error(
					`[PhysicsWasmLoader] Missing gzip asset: ${ gzipUri } `
						+ `(${
							gzipResponse.status
						} ${ gzipResponse.statusText }). `
						+
					"Uncompressed .wasm files are not published - rebuild via "
						+ "GzipCompressWasmAssets (see physics-wasm/BUILD.md).",
				);
			}

			const received = new Uint8Array( await gzipResponse.arrayBuffer() );
			const isGzip = received.length >= 2
				&& received[0] === 0x1f
				&& received[1] === 0x8b;

			let payload: ArrayBuffer;

			if ( isGzip ) {
				payload = await new Response(
					new Blob( [received] ).stream()
						.pipeThrough( new DecompressionStream( "gzip" ) ),
				).arrayBuffer();
				CSLogger.LogDebug(
					"[PhysicsWasmLoader] "
						+ `decompressed ${ gzipUri }: ${ payload.byteLength } `
						+ "bytes",
				);
			} else {
				// No gzip magic bytes - the transport (dev server + browser
				// Content-Encoding handling) already decompressed this for us.
				// Nothing left to do.
				payload = received.buffer;
				CSLogger.LogDebug(
					`[PhysicsWasmLoader] ${ gzipUri } arrived pre-decompressed `
						+ `by the transport: ${ payload.byteLength } bytes`,
				);
			}

			return new Response( payload, {
				status: 200,
				headers: {
					"Content-Type": "application/wasm",
					"Content-Length": String( payload.byteLength ),
				},
			} );
		} )();
	}
}

/** @deprecated Use CSPhysicsWasmLoader. */
export { CSPhysicsWasmLoader as PhysicsWasmLoader };
