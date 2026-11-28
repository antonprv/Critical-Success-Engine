// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Decode, Encode } from "@cse/datastream";
import { CSTask, CSTaskCompletionSource } from "@cse/task";
/**
 * Where a project keeps what the player chose (settings, rebound controls), as
 * Unity's PlayerPrefs: JSON values by key, over the platform's storage. After
 * Open, reads and writes are immediate (a cache); writes reach the platform in
 * the background, in order. In the browser that is IndexedDB (big, works in
 * workers, no host headers needed); when it can't be opened the storage works
 * in memory and says why. Export/Import move everything as one readable JSON.
 */

export type FJsonValue = null
	| boolean
	| number
	| string
	| FJsonValue[]
	| { [key: string]: FJsonValue; };

/** A platform's storage: every entry at start, then single writes. */
export interface IStorageBackend {
	readonly Name: string;
	Load(): Promise<Record<string, FJsonValue>>;
	Read?( key: string ): Promise<FJsonValue | undefined>;
	Write( key: string, value: FJsonValue ): Promise<void>;
	Remove( key: string ): Promise<void>;
}

/** Nothing outside this process: tests, and the fallback. */
export class CSMemoryBackend implements IStorageBackend {
	public readonly Name = "Memory";

	public async Load(): Promise<Record<string, FJsonValue>> {
		return {};
	}

	public async Write(): Promise<void> {
		/* kept in the cache */
	}

	public async Remove(): Promise<void> {
		/* kept in the cache */
	}
}

const Store = "entries";

/**
 * The browser's IndexedDB: one database per project, an entry per key. Stored
 * data is a file of sorts (decided 2026-10-24): a development build keeps each
 * value as JSON text, readable in the browser's tools; a release build as
 * MessagePack bytes. Either reads back, whichever wrote it.
 */
export class CSIndexedDbBackend implements IStorageBackend {
	public readonly Name = "IndexedDB";

	private _database: CSTask<IDBDatabase> | null = null;

	/**
	 * factory: the platform's indexedDB (null where there is none); binary:
	 * MessagePack instead of JSON text (a release build).
	 */
	public constructor(
		private readonly _databaseName: string,
		private readonly _factory: IDBFactory | null = globalThis.indexedDB
			?? null,
		// (where nothing defines __DEV__ - tests of other packages - it's
		// development)
		private readonly _binary: boolean = typeof __DEV__ === "boolean"
			&& !__DEV__,
	) {
	}

	public async Load(): Promise<Record<string, FJsonValue>> {
		const database = await this.DatabaseInternal();
		const transaction = database.transaction( Store, "readonly" );
		const [keys, values] = await CSTask.WhenAll(
			[
				Request( transaction.objectStore( Store ).getAllKeys() ),
				Request( transaction.objectStore( Store ).getAll() ),
			],
		);

		return Object.fromEntries(
			keys.map( ( key, i ) => [String( key ), DecodeEntry( values[i] )] ),
		);
	}

	public async Read( key: string ): Promise<FJsonValue | undefined> {
		const database = await this.DatabaseInternal();
		const transaction = database.transaction( Store, "readonly" );
		const value = await Request( transaction.objectStore( Store ).get( key ) );

		return value === undefined ? undefined : DecodeEntry( value );
	}

	public async Write( key: string, value: FJsonValue ): Promise<void> {
		await this.ChangeInternal( ( store ) => store.put(
			this._binary ? Encode( value ) : JSON.stringify( value ),
			key,
		) );
	}

	public async Remove( key: string ): Promise<void> {
		await this.ChangeInternal( ( store ) => store.delete( key ) );
	}

	private async ChangeInternal(
		change: ( store: IDBObjectStore ) => IDBRequest,
	): Promise<void> {
		const transaction = ( await this.DatabaseInternal() ).transaction(
			Store,
			"readwrite",
		);
		change( transaction.objectStore( Store ) );
		const done = new CSTaskCompletionSource();
		transaction.oncomplete = () => done.TrySetResult();
		transaction.onabort = () => done.TrySetError(
			transaction.error ?? new DOMException(
				"IndexedDB write transaction aborted",
				"AbortError",
			),
		);
		await done.Task;
	}

	private DatabaseInternal(): CSTask<IDBDatabase> {
		if ( this._database ) {
			return this._database;
		}
		if ( !this._factory ) {
			return this._database = CSTask.FromError(
				new Error( "not available here" ),
			);
		}
		const opened = new CSTaskCompletionSource<IDBDatabase>();
		const open = this._factory.open( this._databaseName, 1 );
		open.onupgradeneeded = () => open.result.createObjectStore( Store );
		open.onsuccess = () => opened.TrySetResult( open.result );
		open.onerror = () => opened.TrySetError( open.error );
		return this._database = opened.Task;
	}
}

/** Reads development JSON, release MessagePack and legacy objects. */
function DecodeEntry( value: unknown ): FJsonValue {
	if ( value instanceof Uint8Array ) {
		return Decode( value ) as FJsonValue;
	}
	return typeof value === "string" ? JSON.parse( value ) : value as FJsonValue;
}

function Request<T>( request: IDBRequest<T> ): CSTask<T> {
	const done = new CSTaskCompletionSource<T>();
	request.onsuccess = () => done.TrySetResult( request.result );
	request.onerror = () => done.TrySetError( request.error );
	return done.Task;
}

const Copy = <T extends FJsonValue>( value: T ): T => JSON.parse(
	JSON.stringify( value ),
) as T;

export class CSSettingsStorage {
	private readonly _cache = new Map<string, FJsonValue>();

	private _backend: IStorageBackend;

	private _writes: CSTask = CSTask.CompletedTask;

	private _problem: string | null = null;

	public constructor( backend: IStorageBackend ) {
		this._backend = backend;
	}

	/**
	 * The storage in use ("IndexedDB", or "Memory" when the platform's couldn't
	 * be used).
	 */
	public get Backend(): string {
		return this._backend.Name;
	}

	/**
	 * Why the platform's storage isn't used or a write failed (null when all is
	 * well).
	 */
	public get Problem(): string | null {
		return this._problem;
	}

	public get Keys(): string[] {
		return [...this._cache.keys()];
	}

	/**
	 * Loads everything kept; when the platform's storage can't be opened,
	 * carries on in memory.
	 */
	public async Open(): Promise<void> {
		try {
			for ( const [key, value] of Object.entries(
				await this._backend.Load(),
			) ) {
				this._cache.set( key, value );
			}
		} catch ( error ) {
			this._problem =
				`${ this._backend.Name }: ${ ( error as Error ).message }`;
			this._backend = new CSMemoryBackend();
		}
	}

	public Has( key: string ): boolean {
		return this._cache.has( key );
	}

	public Get<T extends FJsonValue>( key: string, fallback: T ): T {
		return this._cache.has( key )
			? Copy( this._cache.get( key ) as T )
			: fallback;
	}

	public Set( key: string, value: FJsonValue ): void {
		const copy = Copy( value );
		this._cache.set( key, copy );
		this.QueueInternal( ( backend ) => backend.Write( key, copy ) );
	}

	public Delete( key: string ): void {
		this._cache.delete( key );
		this.QueueInternal( ( backend ) => backend.Remove( key ) );
	}

	/** Waits until every write so far has reached the platform's storage. */
	public Flush(): CSTask {
		return this._writes;
	}

	/** Everything, as one readable JSON (a player's own backup). */
	public Export(): string {
		return JSON.stringify( Object.fromEntries( this._cache ), null, 2 );
	}

	/**
	 * Replaces everything with an exported file's contents; a file that isn't
	 * one changes nothing.
	 */
	public Import( text: string ): void {
		let raw: unknown;

		try {
			raw = JSON.parse( text );
		} catch {
			throw new Error( "Not a settings file: not JSON" );
		}
		if ( typeof raw !== "object" || raw === null || Array.isArray( raw ) ) {
			throw new Error(
				"Not a settings file: it must be an object of keys",
			);
		}
		for ( const key of this.Keys ) {
			this.Delete( key );
		}
		for ( const [key, value] of Object.entries( raw ) ) {
			this.Set( key, value as FJsonValue );
		}
	}

	private QueueInternal( write: ( backend: IStorageBackend ) => Promise<void> ): void {
		const backend = this._backend;
		this._writes = this._writes.then( () => write( backend ) )
			.catch( ( error: Error ) => {
				this._problem = `${ backend.Name }: ${ error.message }`;
			} );
	}
}

/** @deprecated Use IStorageBackend. */
export type { IStorageBackend as StorageBackend };

/** @deprecated Use FJsonValue. */
export type { FJsonValue as JsonValue };

/** @deprecated Use CSSettingsStorage. */
export { CSSettingsStorage as SettingsStorage };

/** @deprecated Use CSMemoryBackend. */
export { CSMemoryBackend as MemoryBackend };

/** @deprecated Use CSIndexedDbBackend. */
export { CSIndexedDbBackend as IndexedDbBackend };
