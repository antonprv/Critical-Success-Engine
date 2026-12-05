// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

type FReply = Record<string, unknown>;
type FExchange = {
	Resolve: ( reply: FReply ) => void;
	Reject: ( error: Error ) => void;
};
export type FManagedCompilerEdit = {
	Status: "prepared";
	Id: number;
	ModuleVersionId: string;
	Metadata: string;
	Il: string;
	Pdb: string;
} | { Status: "deferred" | "rejected"; Error: string; };

const RequestByteLimit = 1024 * 1024;
const ReplyByteLimit = 4 * 1024 * 1024;
const ReplyDeadline = 30_000;

/** One direct dotnet child and one in-flight request per Play session. */
export class CSManagedCompilerProcess {
	public readonly Ready: Promise<void>;

	private readonly _closed: Promise<void>;

	private _stopped = false;

	private _exchange: FExchange | undefined;

	private _timer?: ReturnType<typeof setTimeout>;

	private _bytes = 0;

	private _chunks: Buffer[] = [];

	private _prepared: number | undefined;

	public static Start(
		toolDll: string,
		assembly: string,
		project: string,
		mvid: string,
	): CSManagedCompilerProcess {
		const child = spawn(
			"dotnet",
			[toolDll, "--hot-reload-session", assembly, project, mvid],
			{
				cwd: project, windowsHide: true,
				stdio: ["pipe", "pipe", "pipe"],
			},
		);

		return new CSManagedCompilerProcess( child, mvid );
	}

	public constructor(
		private readonly _child: ChildProcessWithoutNullStreams,
		private readonly _mvid: string,
	) {
		this._closed = new Promise( resolve => {
			_child.once( "close", () => {
				this.Stop( new Error( "Managed compiler process exited" ) );
				resolve();
			} );
		} );
		_child.on( "error", error => this.Stop( error ) );
		_child.stdin.on( "error", error => this.Stop( error ) );
		_child.stdout.on( "data", ( chunk: Buffer ) => this.Receive( chunk ) );
		_child.stderr.resume();
		this.Ready = this.ReceiveReply().then( reply => {
			if ( reply.Status !== "ready"
				|| reply.ModuleVersionId !== this._mvid ) {
				throw this.InvalidReply(
					"Managed compiler did not confirm the running MVID",
				);
			}
		} );
		// The owner may cancel before a readiness waiter has been attached.
		void this.Ready.catch( () => {
		} );
	}

	public async Prepare( source: string, text: string ): Promise<
		FManagedCompilerEdit
	> {
		await this.Ready;
		if ( this._prepared !== undefined ) {
			throw new Error( "A managed compiler delta is already pending" );
		}
		const reply = await this.Send( { Source: source, Text: text } );
		const {
			Status,
			Id,
			ModuleVersionId,
			Metadata,
			Il,
			Pdb,
			Error: error,
		} = reply;

		if ( ( Status === "deferred" || Status === "rejected" )
			&& typeof error === "string" ) {
			return { Status, Error: error.slice( 0, 4096 ) };
		}
		if ( Status !== "prepared" || typeof Id !== "number"
		|| !Number.isSafeInteger( Id ) || Id <= 0
			|| ModuleVersionId !== this._mvid || typeof Metadata !== "string"
			|| typeof Il !== "string" || typeof Pdb !== "string" ) {
			throw this.InvalidReply( "Invalid managed compiler delta" );
		}
		this._prepared = Id;
		return { Status, Id, ModuleVersionId, Metadata, Il, Pdb };
	}

	public async Acknowledge( id: number, applied: boolean ): Promise<void> {
		if ( this._prepared === undefined || this._prepared !== id ) {
			throw new Error(
				"Acknowledgement does not match the pending delta",
			);
		}
		const reply = await this.Send(
			applied ? { Accept: id } : { Discard: id },
		);

		if ( reply.Status !== ( applied ? "accepted" : "discarded" )
			|| reply.Id !== id ) {
			throw this.InvalidReply(
				"Invalid managed compiler acknowledgement",
			);
		}
		this._prepared = undefined;
	}

	public Close(): Promise<void> {
		this.Stop( new Error( "Managed compiler session closed" ) );
		return this._closed;
	}

	private Send( request: FReply ): Promise<FReply> {
		if ( this._stopped || this._exchange ) {
			throw new Error( "Managed compiler is stopped or busy" );
		}
		const line = JSON.stringify( request ) + "\n";

		if ( Buffer.byteLength( line ) > RequestByteLimit ) {
			throw new Error( "Managed compiler request is too large" );
		}
		const reply = this.ReceiveReply();

		this._child.stdin.write( line, error => {
			if ( error ) {
				this.Stop( error );
			}
		} );
		return reply;
	}

	private ReceiveReply(): Promise<FReply> {
		return new Promise( ( resolve, reject ) => {
			this._exchange = { Resolve: resolve, Reject: reject };
			this._timer = setTimeout( () => {
				this.Stop( new Error( "Managed compiler response timed out" ) );
			}, ReplyDeadline );
		} );
	}

	private Receive( chunk: Buffer ): void {
		if ( this._stopped ) {
			return;
		}

		const exchange = this._exchange;

		if ( !exchange ) {
			this.Stop( new Error( "Unexpected managed compiler response" ) );
			return;
		}
		this._bytes += chunk.length;
		if ( this._bytes > ReplyByteLimit ) {
			this.Stop( new Error( "Managed compiler response is too large" ) );
			return;
		}
		this._chunks.push( chunk );
		const end = chunk.indexOf( 10 );

		if ( end === -1 ) {
			return;
		}

		try {
			if ( end !== chunk.length - 1 ) {
				throw new Error(
					"Unexpected additional response",
				);
			}

			const reply: unknown = JSON.parse(
				Buffer.concat( this._chunks ).toString( "utf8" ),
			);

			if ( !reply
				|| typeof reply !== "object"
				|| Array.isArray( reply ) ) {
				throw new Error( "Expected a response object" );
			}
			this.ClearExchange();
			exchange.Resolve( reply as FReply );
		}
		catch {
			this.Stop( new Error( "Malformed managed compiler response" ) );
		}
	}

	private ClearExchange(): void {
		clearTimeout( this._timer );
		this._exchange = undefined;
		this._chunks = [];
		this._bytes = 0;
	}

	private InvalidReply( message: string ): Error {
		const error = new Error( message );

		this.Stop( error );
		return error;
	}

	private Stop( error: Error ): void {
		if ( this._stopped ) {
			return;
		}

		this._stopped = true;
		this._exchange?.Reject( error );
		this.ClearExchange();
		this._child.kill();
	}
}
