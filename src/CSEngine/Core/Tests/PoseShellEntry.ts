// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFile } from "node:fs/promises";
import { MessageChannel, threadId, type MessagePort as NodeMessagePort } from
	"node:worker_threads";
import {
	EGameLogicMsg,
	EPhysOpType,
	EPhysState,
	ERenderMsg,
	ERendOpType,
} from "../Source/Workers/Common/CommonEnums";
import type { FMainToGameLogicMessage } from
	"../Source/Workers/Protocol/GameLogicProtocol";
import { SentCommands } from "./SentCommands";
import { ReadMapDocument } from "../Source/Engine/Scenes/MapDocument";
import type {
	FMapLoadReply,
	FMapLoadRequest,
} from "../Source/Engine/Scenes/CSMapLoader";
import { MapAssets } from "virtual:cse/project";

/** Supplies map replies to the Node fixture, which has no browser Worker. */
class PoseMapWorker {
	public onmessage: ( ( event: { data: FMapLoadReply; } ) => void )
		| null = null;

	private _bTerminated = false;

	public postMessage( { id, url }: FMapLoadRequest ): void {
		const asset = MapAssets.find(
			( entry ) => entry.id === "bouncing-ball",
		);

		if ( !asset
			|| url !== new URL( asset.url, "http://127.0.0.1:4173/" ).href ) {
			this.onmessage?.(
				{ data: { id, error: "Unexpected pose map URL" } },
			);
			return;
		}
		const fixture = new URL(
			"../../../Templates/Blank/Content/Maps/BouncingBall.csemap",
			import.meta.url,
		);
		void readFile( fixture, "utf8" ).then( ( text ) => {
			const map = ReadMapDocument( text );

			if ( !this._bTerminated ) {
				this.onmessage?.(
					{ data: { id, map } },
				);
			}
		} )
			.catch( ( error: Error ) => {
				if ( !this._bTerminated ) {
					this.onmessage?.(
						{ data: { id, error: error.message } },
					);
				}
			} );
	}

	public terminate(): void {
		this._bTerminated = true;
	}
}

/**
 * The real GameLogicWorker shell on this thread. It builds the runtime
 * from Init and forwards CaptureAuthoredPoses to HandleMainMessage.
 */
export async function start( port: NodeMessagePort ): Promise<void> {
	const listeners: Array<( event: { data: unknown; } ) => void > = [];
	const listenerTypes: string[] = [];
	const scope = {
		location: {
			hostname: "test.invalid",
			href: "http://127.0.0.1:4173/",
		},
		addEventListener(
			type: string,
			listener: ( event: { data: unknown; } ) => void,
		): void {
			listenerTypes.push( type );
			if ( type === "message" ) {
				listeners.push( listener );
			}
		},
		postMessage( _message: unknown ): void {
			// Frame-pause replies are outside this capture.
		},
	};

	( globalThis as { self?: typeof scope; } ).self = scope;
	Object.defineProperty(
		globalThis,
		"Worker",
		{ configurable: true, value: PoseMapWorker },
	);
	await import( "../Source/Workers/GameLogicWorker" );
	const render = new Port();
	const physics = new Port();
	const audio = new Port();
	const ui = new Port();
	let renderSeen = 0;
	let physicsSeen = 0;

	dispatch( listeners, {
		type: EGameLogicMsg.Init,
		startScene: "bouncing-ball",
		baseUrl: scope.location.href,
		renderPort: render as unknown as MessagePort,
		physicsPort: physics as unknown as MessagePort,
		audioPort: audio as unknown as MessagePort,
		uiPort: ui as unknown as MessagePort,
	} );
	const deadline = Date.now() + 90_000;
	let snapshot: unknown = null;

	while ( Date.now() < deadline && !snapshot ) {
		render.Receive( { type: ERenderMsg.Ready } );
		physics.Receive( { state: EPhysState.Ready } );
		physicsSeen = ackPhysics( physics, physicsSeen );
		renderSeen = ackRender( render, renderSeen );
		if ( ui.sent.length > 0 ) {
			snapshot = await ask( listeners );
		}
		if ( !snapshot ) {
			await delay( 20 );
		}
	}
	if ( !snapshot ) {
		throw new Error(
			"bouncing-ball snapshot did not arrive"
				+ ` (listeners ${ listenerTypes.join( "," ) },`
				+ ` ui ${ ui.sent.length },`
				+ ` render ${ render.sent.length })`,
		);
	}
	port.on( "message", ( message: unknown ) => {
		if ( !message || typeof message !== "object" ) {
			return;
		}
		if ( ( message as { kind?: unknown; } ).kind !== "again" ) {
			return;
		}
		void ask( listeners ).then( ( next ) => {
			port.postMessage( { kind: "again", snapshot: next } );
		} );
	} );
	port.postMessage( {
		kind: "ready",
		threadId,
		pid: process.pid,
		listeners: listeners.length,
		listenerTypes,
		snapshot,
	} );
}

class Port {
	public readonly sent: unknown[] = [];

	public onmessage: ( ( event: { data: unknown; } ) => void ) | null
		= null;

	public postMessage( message: unknown ): void {
		this.sent.push( message );
	}

	public Receive( data: unknown ): void {
		this.onmessage?.( { data } );
	}
}

function dispatch(
	listeners: Array<( event: { data: unknown; } ) => void >,
	message: FMainToGameLogicMessage,
): void {
	const event = { data: message };

	for ( const listener of listeners ) {
		listener( event );
	}
}

function ask(
	listeners: Array<( event: { data: unknown; } ) => void >,
): Promise<unknown> {
	const channel = new MessageChannel();

	return new Promise( ( resolve ) => {
		const timer = setTimeout( () => resolve( null ), 250 );

		channel.port1.on( "message", ( snapshot: unknown ) => {
			clearTimeout( timer );
			channel.port1.close();
			resolve( snapshot );
		} );
		dispatch( listeners, {
			type: EGameLogicMsg.CaptureAuthoredPoses,
			reply: channel.port2 as unknown as MessagePort,
		} );
	} );
}

function ackPhysics( physics: Port, seen: number ): number {
	for ( ; seen < physics.sent.length; seen++ ) {
		const message = physics.sent[seen];

		if ( !message || typeof message !== "object"
			|| !( "commands" in message ) ) {
			continue;
		}
		for ( const command of SentCommands( message ) ) {
			if ( command.operation === EPhysOpType.Sync ) {
				physics.Receive( {
					state: EPhysState.SyncAck, token: command.token,
				} );
			}
		}
	}
	return seen;
}

function ackRender( render: Port, seen: number ): number {
	for ( ; seen < render.sent.length; seen++ ) {
		const message = render.sent[seen] as {
			operation?: number;
			token?: number;
		};

		if ( message.operation === ERendOpType.Sync ) {
			render.Receive( {
				type: ERenderMsg.SyncAck, token: message.token,
			} );
		}
	}
	return seen;
}

function delay( ms: number ): Promise<void> {
	return new Promise( ( resolve ) => {
		setTimeout( resolve, ms );
	} );
}
