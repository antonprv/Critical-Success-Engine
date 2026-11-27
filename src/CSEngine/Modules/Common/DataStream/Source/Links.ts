// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSDataStream, IStreamLink } from "./DataStream.ts";
import { BatchBuffers, type FStreamBatch } from "./SlotCodec.ts";

/**
 * The part of a MessagePort / Worker / DedicatedWorkerGlobalScope a link needs.
 */
export interface IStreamPort {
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
export function WorkerLink( port: IStreamPort ): IStreamLink {
	return {
		Send: ( batch ) => port.postMessage(
			{ StreamBatch: batch },
			BatchBuffers( batch ),
		),
		OnReceive: ( receive ) => port.addEventListener(
			"message",
			( event ) => {
				const batch = ( event.data as { StreamBatch?: FStreamBatch; }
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
	a: CSDataStream,
	b: CSDataStream,
	spy?: ( batch: FStreamBatch ) => void,
): void {
	// Connect hands over each side's receiver before anything can be sent.
	let toA!: ( batch: FStreamBatch ) => void;
	let toB!: ( batch: FStreamBatch ) => void;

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

/** @deprecated Use IStreamPort. */
export type { IStreamPort as PortLike };
