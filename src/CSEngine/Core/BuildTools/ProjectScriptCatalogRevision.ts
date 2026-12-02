// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FScriptCatalogEntry,
	FScriptCatalogSnapshot,
} from "../Source/Engine/Projects/ProjectScriptCatalogStatus.ts";

/**
 * One transaction stream per persistent dev server. No gameplay is evaluated.
 */
export class CSProjectScriptCatalogRevision {
	private readonly _controller = new AbortController();

	private _snapshot: FScriptCatalogSnapshot = {
		state: "building", revision: 1, completed: 0, successful: 0,
		error: null, entries: [],
	};

	private _pending: Promise<void> | null = null;

	private _timer: ReturnType<typeof setTimeout> | null = null;

	private _closed = false;

	public constructor(
		private readonly _build: ( signal: AbortSignal ) => Promise<
			readonly FScriptCatalogEntry[]
		>,
		private readonly _invalidate: () => void,
		private readonly _log: ( detail: string ) => void,
	) {
	}

	public get Snapshot(): FScriptCatalogSnapshot {
		return this._snapshot;
	}

	public Start(): void {
		this.ScheduleInternal();
	}

	public Changed(): void {
		if ( this._closed ) {
			return;
		}
		this._snapshot = {
			...this._snapshot, state: "building",
			revision: this._snapshot.revision + 1, error: null,
		};
		this._invalidate();
		this.ScheduleInternal();
	}

	private CancelTimerInternal(): void {
		if ( this._timer !== null ) {
			clearTimeout( this._timer );
			this._timer = null;
		}
	}

	private ScheduleInternal(): void {
		this.CancelTimerInternal();
		this._timer = setTimeout( () => {
			this._timer = null;
			void this.RefreshInternal();
		}, 100 );
	}

	private RefreshInternal(): Promise<void> {
		if ( this._closed || this._snapshot.state !== "building" ) {
			return Promise.resolve();
		}
		if ( this._pending ) {
			return this._pending;
		}
		const revision = this._snapshot.revision;
		this._pending = Promise.resolve().then( async () => {
			try {
				const entries = await this._build( this._controller.signal );

				if ( this._closed
					|| revision !== this._snapshot.revision ) {
					return;
				}
				this._snapshot = {
					state: "ready", revision, completed: revision,
					successful: revision, error: null, entries,
				};
			}
			catch ( error ) {
				if ( this._closed
					|| revision !== this._snapshot.revision ) {
					return;
				}
				const message = error instanceof Error
					? error.message
					: String( error );
				this._snapshot = {
					...this._snapshot, state: "failed", completed: revision,
					error: message.slice( 0, 4096 ),
				};
				this._log(
					error instanceof Error ? error.stack ?? message : message,
				);
			}
			finally {
				this._pending = null;
				if ( !this._closed ) {
					this._invalidate();
					if ( this._snapshot.state === "building"
						&& this._timer === null ) {
						this.ScheduleInternal();
					}
				}
			}
		} );
		return this._pending;
	}

	/** Never use old metadata to import constructors from broken/new source. */
	public async Current(): Promise<readonly FScriptCatalogEntry[]> {
		while ( !this._closed && this._snapshot.state === "building" ) {
			this.CancelTimerInternal();
			await this.RefreshInternal();
		}
		if ( this._closed ) {
			throw new Error( "Script catalog server closed" );
		}
		if ( this._snapshot.state === "failed" ) {
			throw new Error(
				this._snapshot.error!,
			);
		}
		return this._snapshot.entries;
	}

	public Close(): void {
		this._closed = true;
		this._controller.abort();
		this.CancelTimerInternal();
	}
}
