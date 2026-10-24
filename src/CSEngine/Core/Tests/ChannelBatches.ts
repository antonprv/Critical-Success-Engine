// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	LocalAreas, ReadValue, SlotReader, SlotWriter, WriteValue,
	type StreamBatch,
} from "@cse/datastream";

/** A batch of [channel, payload] messages, as ChannelHub sends them. */
export function ChannelBatch( messages: [string, unknown][] ): StreamBatch {
	const writer = new SlotWriter( LocalAreas() );

	writer.Number( messages.length );
	for ( const [channel, payload] of messages ) {
		writer.String( channel );
		WriteValue( writer, payload );
	}
	return writer.ToBatch();
}

/** A batch's messages, as [channel, payload]. */
export function ReadChannelBatch( batch: StreamBatch ): [string, unknown][] {
	const reader = new SlotReader( batch );

	return reader.Array( () => [ reader.String(), ReadValue( reader ) ] );
}
