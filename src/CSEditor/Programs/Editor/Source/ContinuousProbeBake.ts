/** Serializes dirty bake documents and suspends background work while busy. */
export class CSContinuousProbeBake {
	private readonly dirty = new Set<string>();
	private enabled = false;
	private busy = false;
	private active?: { path: string; request: AbortController; };

	public constructor(
		private readonly bake: ( path: string, signal: AbortSignal ) => Promise<unknown>,
		private readonly failed: ( path: string, error: unknown ) => void,
	) {}

	public SetContinuous( enabled: boolean ): void {
		this.enabled = enabled;
		this.ReconcileInternal();
	}

	public SetBusy( busy: boolean ): void {
		this.busy = busy;
		this.ReconcileInternal();
	}

	public Reset(): void {
		this.active?.request.abort();
		this.dirty.clear();
	}

	public Invalidate( path: string ): void {
		this.dirty.add( path );
		if ( this.active?.path === path ) this.active.request.abort();
		this.ReconcileInternal();
	}

	private ReconcileInternal(): void {
		if ( !this.enabled || this.busy ) {
			if ( this.active && !this.active.request.signal.aborted ) {
				this.dirty.add( this.active.path );
				this.active.request.abort();
			}
			return;
		}
		if ( this.active ) return;
		const path = this.dirty.values().next().value;
		if ( path === undefined ) return;
		this.dirty.delete( path );
		const request = new AbortController();
		this.active = { path, request };
		void this.RunInternal( path, request.signal );
	}

	private async RunInternal( path: string, signal: AbortSignal ): Promise<void> {
		try {
			await this.bake( path, signal );
		} catch ( error ) {
			if ( !signal.aborted ) this.failed( path, error );
		} finally {
			delete this.active;
			this.ReconcileInternal();
		}
	}
}

/** @deprecated Use CSContinuousProbeBake. */
export { CSContinuousProbeBake as ContinuousProbeBake };
