// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	createHash,
	randomBytes,
	randomUUID,
	timingSafeEqual,
} from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

export const ProjectLogSessionsRoute = "/__cse/log-sessions";
export const ProjectLogSessionHeader = "x-cse-log-session";
const PlaySessionHeader = "x-cse-play-session";
const MaxSessions = 32;
const MaxProducers = 64;
export const ProjectLogBatchHeader = "x-cse-log-batch";

interface FLogBatchReceipt {
	Sequence: number;
	Digest: string;
}

type TLogBatchDecision = { Status: number; } | { Commit(): void; };

/** Tokens are valid only in the Vite process that issued them. */
export class CSProjectLogSessions {
	private readonly _sessions = new Map<
		string,
		{ Id: string; Play: boolean; Receipts: Map<string, FLogBatchReceipt>; }
	>();

	private readonly _revokeListeners = new Set<( token: string ) => void>();

	private readonly _authorization: Buffer;

	public constructor( desktopKey: string ) {
		if ( !/^[a-f0-9]{64}$/u.test( desktopKey ) ) {
			throw new Error( "Invalid Desktop log session key" );
		}
		this._authorization = Buffer.from( `Bearer ${ desktopKey }` );
	}

	public Session( token: string | undefined ): string | null {
		return token === undefined ? null : this._sessions.get( token )?.Id
			?? null;
	}

	/**
	 * A producer has one outstanding numbered batch. Prepare synchronously
	 * with the append; commit the receipt only after the sink succeeds.
	 * Never evict a producer: an older sequence must not become a new write.
	 */
	public PrepareBatch(
		token: string | undefined, header: unknown, body: string,
	): TLogBatchDecision {
		const session = token === undefined
			? undefined
			: this._sessions.get( token );

		if ( !session ) {
			return { Status: 403 };
		}
		if ( typeof header !== "string" ) {
			return { Status: 400 };
		}
		const match =
			/^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}):([1-9]\d*)$/u.exec(
				header,
			);
		const sequence = Number( match?.[2] );

		if ( !match || !Number.isSafeInteger( sequence ) ) {
			return { Status: 400 };
		}
		const producer = match[1]!;
		const previous = session.Receipts.get( producer );
		const digest = createHash( "sha256" ).update( body )
			.digest( "hex" );

		if ( previous?.Sequence === sequence ) {
			return { Status: previous.Digest === digest ? 204 : 409 };
		}
		if ( sequence !== ( previous?.Sequence ?? 0 ) + 1 ) {
			return { Status: 409 };
		}
		if ( !previous && session.Receipts.size >= MaxProducers ) {
			return { Status: 429 };
		}
		return {
			Commit: () => {
				session.Receipts.set(
					producer,
					{ Sequence: sequence, Digest: digest },
				);
			},
		};
	}

	public OwnsPlay( token: string ): boolean {
		return this._sessions.get( token )?.Play === true;
	}

	public OnRevoke( listener: ( token: string ) => void ): () => void {
		this._revokeListeners.add( listener );
		return () => {
			this._revokeListeners.delete( listener );
		};
	}

	public Handle( request: IncomingMessage, response: ServerResponse ): void {
		const supplied = Buffer.from( request.headers.authorization ?? "" );

		response.setHeader( "Cache-Control", "no-store" );
		if ( request.headers.origin !== undefined
			|| supplied.length !== this._authorization.length
			|| !timingSafeEqual( supplied, this._authorization ) ) {
			response.statusCode = 403;
			response.end();
			return;
		}
		if ( request.method === "DELETE" ) {
			const token = request.headers[ProjectLogSessionHeader];

			if ( typeof token === "string" && this._sessions.delete( token ) ) {
				for ( const listener of this._revokeListeners ) {
					listener( token );
				}
			}
			response.statusCode = 204;
			response.end();
			return;
		}
		if ( request.method !== "POST" ) {
			response.setHeader( "Allow", "POST, DELETE" );
			response.statusCode = 405;
			response.end();
			return;
		}
		if ( this._sessions.size >= MaxSessions ) {
			response.statusCode = 429;
			response.end();
			return;
		}
		const token = randomBytes( 32 ).toString( "hex" );
		const id = randomUUID();

		this._sessions.set(
			token,
			{
				Id: id,
				Play: request.headers[PlaySessionHeader] === "1",
				Receipts: new Map(),
			},
		);
		response.setHeader( "Content-Type", "application/json; charset=utf-8" );
		response.statusCode = 201;
		response.end( JSON.stringify( { id, token } ) );
	}
}
