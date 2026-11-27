// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { IPhysicsBridgeExports } from "./Physics/PhysicsBridgeContract";
import { LoadNativePhysics } from "./Physics/PhysicsNativeBridge";

/**
 * The physics worker on the desktop: PhysicsWorker.ts run in Electron's utility
 * process (Node), on the native physics library instead of WebAssembly. The
 * page's orchestrator sends the worker's messages through the shell (preload,
 * main) as it would post them to a web worker; the ports in them come as
 * Electron's MessagePortMain, made to look like the web's here. Built into
 * <site>/physics-native/physics-host.mjs with the library next to it
 * (BuildTools/PhysicsNativePlugin.ts).
 */

/** An Electron MessagePortMain: Node's events, not the web's. */
export interface IMainPort {
	on(
		event: "message",
		listener: ( event: { data: unknown; } ) => void
	): void;
	postMessage( message: unknown ): void;
	start(): void;
	close(): void;
}

/** What the shell sends: the worker's message, the ports it had (by name). */
export interface FHostMessage {
	message: Record<string, unknown>;
	/** The message's fields that were ports, in the order of the ports. */
	ports: string[];
}

/**
 * A MessagePortMain with the web MessagePort's surface the worker uses:
 * onmessage, postMessage (what it would transfer is copied across processes).
 */
export function WebPort( port: IMainPort ): MessagePort {
	let handler: ( ( event: { data: unknown; } ) => void ) | null = null;

	port.on( "message", ( event ) => handler?.( { data: event.data } ) );
	return {
		set onmessage(
			listener: ( ( event: { data: unknown; } ) => void ) | null,
		) {
			handler = listener;
			port.start();
		},
		get onmessage() {
			return handler;
		},
		postMessage: ( message: unknown ) => port.postMessage( message ),
		start: () => port.start(),
		close: () => port.close(),
	} as unknown as MessagePort;
}

/**
 * Makes this process look like a worker to PhysicsWorker.ts (self, its
 * message listeners, a location) and feeds it what the parent port receives;
 * the bridge is the library at `library`. Returns the function that delivers
 * one parent message (the tests call it).
 */
export function HostPhysics(
	library: string,
	load: ( path: string ) => IPhysicsBridgeExports = LoadNativePhysics,
): ( data: FHostMessage, ports: IMainPort[] ) => void {
	const listeners: ( ( event: { data: unknown; } ) => void )[] = [];
	const scope = globalThis as unknown as Record<string, unknown>;

	scope["self"] = globalThis;
	scope["location"] ??= {
		hostname: "desktop.invalid",
		href: "file:///physics-host.mjs",
	};
	scope["addEventListener"] = (
		type: string,
		listener: ( event: { data: unknown; } ) => void,
	) => {
		if ( type === "message" ) {
			listeners.push( listener );
		}
	};
	scope["postMessage"] = () => undefined;
	scope["__cseNativePhysics"] = () => Promise.resolve( load( library ) );

	return ( data, ports ) => {
		const message = { ...data.message };

		data.ports.forEach( ( field, i ) => {
			message[field] = WebPort( ports[i]! );
		} );
		for ( const listener of listeners ) {
			listener( { data: message } );
		}
	};
}

/** Electron's process.parentPort in a utility process. */
export interface IParentPort {
	on(
		event: "message",
		listener: ( event: { data: FHostMessage; ports: IMainPort[]; } ) => void,
	): void;
}

/**
 * The utility process's start: hosts the worker (HostPhysics), loads it
 * (`worker`: an import of PhysicsWorker.ts), then hands it what the parent
 * sent - what came while it loaded, too, in order.
 */
export async function StartPhysicsHost(
	parent: IParentPort,
	library: string,
	worker: () => Promise<unknown>,
	host: typeof HostPhysics = HostPhysics,
): Promise<void> {
	const deliver = host( library );
	const early: { data: FHostMessage; ports: IMainPort[]; }[] = [];
	let loaded = false;

	parent.on( "message", ( event ) => {
		if ( loaded ) {
			deliver( event.data, event.ports );
		}
		else {
			early.push( event );
		}
	} );
	await worker();
	loaded = true;
	for ( const event of early.splice( 0 ) ) {
		deliver( event.data, event.ports );
	}
}

/**
 * The step times every `everyMs` (the perf probe's "physics" and "bodies"
 * samples, taken) as one line for the shell's log: the perf harness can't
 * reach a utility process's probe. The shell asks for it with
 * --cse-physics-stats.
 */
export function ReportPhysicsStats(
	take: () => Record<string, number[]>,
	write: ( line: string ) => void,
	everyMs = 2000,
): ReturnType<typeof setInterval> {
	return setInterval( () => {
		const samples = take();
		const steps = [...samples["physics"] ?? []].sort( ( a, b ) => a - b );

		if ( steps.length === 0 ) {
			return;
		}
		const at = ( share: number ) => steps[Math.min(
			steps.length - 1,
			Math.floor( steps.length * share ),
		)]!.toFixed( 2 );
		const bodies = samples["bodies"]?.at( -1 ) ?? 0;

		write(
			`stats steps ${ steps.length } ms p50 ${ at( 0.5 ) } `
				+ `p99 ${ at( 0.99 ) } max ${ at( 1 ) } bodies ${ bodies }`,
		);
	}, everyMs );
}

/** @deprecated Use IMainPort. */
export type { IMainPort as MainPort };

/** @deprecated Use FHostMessage. */
export type { FHostMessage as HostMessage };

/** @deprecated Use IParentPort. */
export type { IParentPort as ParentPort };
