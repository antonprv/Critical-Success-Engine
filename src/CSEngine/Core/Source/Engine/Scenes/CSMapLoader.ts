import { CSTask, CSTaskCompletionSource } from "@cse/task";
import type { FMapDocument } from "./MapDocument";

export interface FMapAsset {
	readonly id: string;
	readonly name: string;
	readonly description: string;
	readonly url: string;
}

export interface FMapLoadRequest {
	readonly id: number;
	readonly url: string;
}

export type FMapLoadReply = {
	readonly id: number;
	readonly map: FMapDocument;
} | {
	readonly id: number;
	readonly error: string;
};

interface FPendingMapLoad {
	readonly mapId: string;
	readonly completion: CSTaskCompletionSource<FMapDocument>;
	readonly timer: ReturnType<typeof setTimeout>;
}

export class CSMapLoader {
	private _worker: Worker | undefined;

	private _nextId = 0;

	private readonly _pending = new Map<number, FPendingMapLoad>();

	public constructor(
		private readonly _catalog: readonly FMapAsset[],
		private readonly _baseUrl: string,
	) {
	}

	public Load(
		name: string, onMapLoaded?: ( map: FMapDocument ) => void,
	): CSTask<FMapDocument> {
		const matches = this._catalog.filter(
			( entry ) => entry.name === name,
		);
		const asset = this._catalog.find( ( entry ) => entry.id === name )
			?? ( matches.length === 1 ? matches[0] : undefined );

		if ( !asset ) {
			const message = matches.length > 1
				? "Ambiguous map name"
				: "Unknown map";

			return CSTask.FromError( new Error( `${ message } "${ name }"` ) );
		}

		const completion = new CSTaskCompletionSource<FMapDocument>();
		const id = ++this._nextId;

		try {
			const url = new URL( asset.url, this._baseUrl ).href;
			const worker = this._worker ?? this.StartWorkerInternal();
			const timer = setTimeout( () => this.OnReplyInternal( worker, {
				id, error: `Map "${ name }" did not finish loading`,
			} ), 30_000 );

			this._pending.set( id, { mapId: asset.id, completion, timer } );
			worker.postMessage( { id, url } satisfies FMapLoadRequest );
		} catch ( error ) {
			this.RemovePendingInternal( id );
			completion.TrySetError( error );
		}

		return onMapLoaded ? completion.Task.then( ( map ) => {
			onMapLoaded( map );
			return map;
		} ) : completion.Task;
	}

	private StartWorkerInternal(): Worker {
		const worker = new Worker(
			new URL( "../../Workers/MapLoaderWorker.ts", import.meta.url ),
			{ type: "module" },
		);

		this._worker = worker;
		worker.onmessage = ( event: MessageEvent<FMapLoadReply> ) => (
			this.OnReplyInternal( worker, event.data )
		);
		worker.onerror = ( event ) => this.FailWorkerInternal(
			worker, new Error( event.message || "Map worker failed" ),
		);
		worker.onmessageerror = () => this.FailWorkerInternal(
			worker, new Error( "Map worker returned unreadable data" ),
		);
		return worker;
	}

	private OnReplyInternal( worker: Worker, reply: FMapLoadReply ): void {
		if ( worker !== this._worker ) {
			return;
		}
		const pending = this.RemovePendingInternal( reply.id );

		if ( !pending ) {
			return;
		}
		if ( "error" in reply ) {
			pending.completion.TrySetError( new Error( reply.error ) );
		}
		else if ( reply.map.id !== pending.mapId ) {
			pending.completion.TrySetError( new Error(
				`Expected map "${ pending.mapId }", found "${ reply.map.id }"`,
			) );
		}
		else {
			pending.completion.TrySetResult( reply.map );
		}
	}

	private RemovePendingInternal( id: number ): FPendingMapLoad | undefined {
		const pending = this._pending.get( id );

		if ( pending ) {
			clearTimeout( pending.timer );
			this._pending.delete( id );
		}
		if ( !this._pending.size && this._worker ) {
			this._worker.terminate();
			this._worker = undefined;
		}
		return pending;
	}

	private FailWorkerInternal( worker: Worker, error: Error ): void {
		if ( worker !== this._worker ) {
			return;
		}
		const pending = [...this._pending.values()];

		this._pending.clear();
		this._worker = undefined;
		worker.terminate();
		for ( const request of pending ) {
			clearTimeout( request.timer );
			request.completion.TrySetError( error );
		}
	}
}
