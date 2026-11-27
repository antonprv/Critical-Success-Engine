// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import type { StreamBatch } from "@cse/datastream";
import { ChannelAck, ReadChannelBatch } from "./ChannelBatches";
import { ChannelHub, CSChannelHub } from "../Source/Engine/Core/Channels";

describe( "ChannelHub: plugin messages between threads", () => {
	it( "keeps the previous export on the same constructor", () => {
		expect( ChannelHub ).toBe( CSChannelHub );
	} );

	it(
		"posts wait until the thread is connected, then go out in order; later "
			+ "posts go straight out",
		() => {
			const hub = new CSChannelHub();
			hub.Post( "ui", { op: "show", id: "Hud" } );
			hub.Post( "audio", 1 );
			const send = vi.fn();
			hub.Connect( send );
			expect( send.mock.calls )
				.toEqual( [["ui", { op: "show", id: "Hud" }], ["audio", 1]] );
			hub.Post( "ui", 2 );
			expect( send ).toHaveBeenLastCalledWith( "ui", 2 );
			expect( hub.Connected ).toBe( true );
		},
	);

	it(
		"delivers what arrives to the handlers of that channel only, until "
			+ "they unsubscribe",
		() => {
			const hub = new CSChannelHub();
			const ui = vi.fn();
			const other = vi.fn();
			const off = hub.On( "ui", ui );
			hub.On( "other", other );
			hub.Deliver( "ui", { op: "event" } );
			off();
			hub.Deliver( "ui", "late" );
			hub.Deliver( "nobody-listens", 0 );
			expect( ui.mock.calls ).toEqual( [[{ op: "event" }]] );
			expect( other ).not.toHaveBeenCalled();
		},
	);

	it(
		"across threads, everything posted in one synchronous run goes out as "
			+ "one batch of typed arrays, and a batch from the other side is "
			+ "delivered message by message",
		async () => {
			const hub = new CSChannelHub();
			hub.Post( "ui", { op: "show", id: "Hud" } ); // before connecting
			const batches: StreamBatch[] = [];
			hub.ConnectBatched( ( batch ) => batches.push( batch ) );
			hub.Post(
				"ui",
				{ op: "set-text", id: "Hud", widget: "Coins", text: "1" },
			);
			hub.Post( "input", { Rebind: "Jump" } );
			expect( batches ).toEqual( [] ); // not yet: the run isn't over
			await Promise.resolve();
			expect( batches ).toHaveLength( 1 );
			expect( ReadChannelBatch( batches[0]! ) ).toEqual( [
				["ui", { op: "show", id: "Hud" }],
				[
					"ui",
					{ op: "set-text", id: "Hud", widget: "Coins", text: "1" },
				],
				["input", { Rebind: "Jump" }],
			] );
			// the first not taken yet: the next waits, and grows
			hub.Post( "ui", 2 );
			hub.Flush();
			hub.Post( "ui", 3 );
			await Promise.resolve();
			expect( batches ).toHaveLength( 1 );
			// taken (the other side's acknowledgement): it goes at once, one
			// batch of both
			hub.Receive( ChannelAck() );
			expect( batches ).toHaveLength( 2 );
			expect( ReadChannelBatch( batches[1]! ) )
				.toEqual( [ [ "ui", 2 ], [ "ui", 3 ] ] );
			hub.Receive( ChannelAck() );
			hub.Flush(); // nothing left: nothing sent
			expect( batches ).toHaveLength( 2 );
			expect( ReadChannelBatch( ChannelAck() ) ).toEqual( [] );
			expect( hub.Connected ).toBe( true );

			const got: unknown[] = [];
			const other = new CSChannelHub();
			other.On( "ui", ( payload ) => got.push( payload ) );
			other.Receive( batches[0]! );
			expect( got ).toEqual( [
				{ op: "show", id: "Hud" },
				{ op: "set-text", id: "Hud", widget: "Coins", text: "1" },
			] );
			// keyed values: the newest of each key waits, in the place of the
			// first (keys are a channel's own)
			hub.PostLatest( "ui", "coins", 1 );
			hub.PostLatest( "hud", "coins", "other channel" );
			hub.PostLatest( "ui", "coins", 2 );
			hub.Receive( ChannelAck() ); // the batch before taken: these go
			expect( ReadChannelBatch( batches.at( -1 )! ) )
				.toEqual( [ [ "ui", 2 ], [ "hud", "other channel" ] ] );
			const direct: unknown[] = [];
			const near = new CSChannelHub();

			near.PostLatest( "ui", "k", "waits" );
			near.Connect( ( _channel, payload ) => direct.push( payload ) );
			near.PostLatest( "ui", "k", "at once" );
			expect( direct ).toEqual( [ "waits", "at once" ] );
			// a side on another thread acknowledges what it took
			const acks: StreamBatch[] = [];
			const side = new CSChannelHub();

			side.ConnectBatched( ( batch ) => acks.push( batch ) );
			side.Receive( batches[0]! );
			expect( acks.map( ( ack ) => ack.Numbers[0] ) ).toEqual( [ -1 ] );
		},
	);
} );
