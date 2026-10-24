// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { DataStream, StreamLink } from "./DataStream.ts";
import type { StreamBatch } from "./SlotCodec.ts";

/**
 * The part of a MessagePort / Worker / DedicatedWorkerGlobalScope a link needs.
 */
export interface PortLike {
	postMessage( message: unknown, transfer: ArrayBuffer[] ): void;
	addEventListener(
		type: "message",
		listener: ( event: { data: unknown; } ) => void
	): void;
}

/**
 * A link over a worker boundary: each batch is posted with its three buffers
 * transferred (no copy); anything on the port that isn't a batch is ignored,
 * so the port can carry other messages too.
 */
export function WorkerLink( port: PortLike ): StreamLink {
	return {
		Send: ( batch ) => port.postMessage(
			{ StreamBatch: batch },
			[
				batch.Numbers.buffer as ArrayBuffer,
				batch.Chars.buffer as ArrayBuffer,
				batch.Bytes.buffer as ArrayBuffer,
			],
		),
		OnReceive: ( receive ) => port.addEventListener(
			"message",
			( event ) => {
				const batch = ( event.data as { StreamBatch?: StreamBatch; }
					| null )
					?.StreamBatch;

				if ( batch?.Numbers instanceof Float64Array ) {
					receive( batch );
				}
			},
		),
	};
}

/**
 * Joins two streams of the same thread directly (tests, or two halves of the
 * engine that should not know each other); `spy` sees every batch.
 */
export function LinkStreams(
	a: DataStream,
	b: DataStream,
	spy?: ( batch: StreamBatch ) => void,
): void {
	// Connect hands over each side's receiver before anything can be sent.
	let toA!: ( batch: StreamBatch ) => void;
	let toB!: ( batch: StreamBatch ) => void;

	a.Connect( {
		Send: ( batch ) => {
			spy?.( batch );
			toB( batch );
		},
		OnReceive: ( receive ) => {
			toA = receive;
		},
	} );
	b.Connect( {
		Send: ( batch ) => {
			spy?.( batch );
			toA( batch );
		},
		OnReceive: ( receive ) => {
			toB = receive;
		},
	} );
}
