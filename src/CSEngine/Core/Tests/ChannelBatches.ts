// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	LocalAreas, ReadValue, SlotReader, SlotWriter, WriteValue,
	type StreamBatch,
} from "@cse/datastream";

/** A batch of [channel, payload] messages, as CSChannelHub sends them. */
export function ChannelBatch( messages: [string, unknown][] ): StreamBatch {
	const writer = new SlotWriter( LocalAreas() );

	writer.Number( messages.length );
	for ( const [channel, payload] of messages ) {
		writer.String( channel );
		WriteValue( writer, payload );
	}
	return writer.ToBatch();
}

/** A batch's messages, as [channel, payload] (an acknowledgement: none). */
export function ReadChannelBatch( batch: StreamBatch ): [string, unknown][] {
	const reader = new SlotReader( batch );

	return batch.Numbers[0]! < 0
		? []
		: reader.Array( () => [ reader.String(), ReadValue( reader ) ] );
}

/** The other side took the last batch (CSChannelHub.Receive sends it). */
export function ChannelAck(): StreamBatch {
	return {
		Numbers: Float64Array.of( -1 ),
		Chars: new Uint16Array(),
		Bytes: new Uint8Array(),
	};
}
