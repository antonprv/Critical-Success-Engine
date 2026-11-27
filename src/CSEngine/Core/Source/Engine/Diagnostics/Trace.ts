// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** What one recorded event is. */
export const enum ETraceKind {
	/** Work: a named span of time (a frame's logic, a draw, a physics step). */
	Span = 0,
	/**
	 * An operation waited for another thread, the GPU, or a lock. An async
	 * admission wait can overlap other work on the same thread.
	 */
	Wait = 1,
	/** A frame of the thread's loop ended: the value is how long it was. */
	Frame = 2,
	/** A number at a moment (draw calls, bodies, heap bytes). */
	Counter = 3,
	/** Something happened (a scene loaded, a stat toggled). */
	Mark = 4,
	/**
	 * Something went wrong: the name is the message and its stack (a Test
	 * build's frames point into its obfuscated code; the profiler maps them
	 * back with the build's symbols).
	 */
	Error = 5,
}

/** One event is these four numbers. */
export const TraceStride = 4;

/**
 * What one thread recorded, as it goes to the page (structured clone, no
 * encoding).
 */
export interface FThreadTrace {
	Thread: string;
	/** The names the events point to. */
	Names: string[];
	/**
	 * Kind, name, start, value - per event, in order of recording. Times are
	 * milliseconds since the epoch (performance.timeOrigin + now), so the
	 * threads line up; a span's or a wait's value is its length, a frame's its
	 * length too.
	 */
	Events: Float64Array;
	/** More events came than one recording keeps: the latest were dropped. */
	Truncated: boolean;
	/**
	 * The thread's script (a worker's URL): what DevTools names it by - a
	 * hardened build's is a hash, which the profiler maps back to the thread.
	 */
	Script?: string;
}

/**
 * Records what a thread does, for the profiler (the console's trace.start):
 * spans, waits, frames, counters, marks. Off it costs one check; on, an event
 * is four numbers written into a chunk of a typed array - nothing allocated
 * per event (a new chunk every 64k events).
 */
export class CSTraceRecorder {
	private _recording = false;

	private _truncated = false;

	private readonly _ids = new Map<string, number>();

	private readonly _names: string[] = [];

	/** Current recording's waits; repeated polls allocate nothing. */
	private readonly _waits = new Map<string, number>();

	private readonly _chunks: Float64Array[] = [];

	private _chunk = new Float64Array( 0 );

	private _at = 0;

	private _count = 0;

	public constructor(
		private _thread: string,
		private readonly _now: () => number = () => performance.now(),
		/** Where this thread's clock starts, in epoch milliseconds. */
		private readonly _origin: number = performance.timeOrigin,
		private readonly _chunkEvents = 65536,
		private readonly _maxEvents = 4_000_000,
	) {
	}

	public get Thread(): string {
		return this._thread;
	}

	/** Names the thread in what it records (a worker's first line). */
	public set Thread( thread: string ) {
		this._thread = thread;
	}

	public get Recording(): boolean {
		return this._recording;
	}

	/** The thread's clock (performance.now()): spans take these. */
	public Now(): number {
		return this._now();
	}

	/** Starts a new recording (what an earlier one had is dropped). */
	public Start(): void {
		this._waits.clear();
		this._ids.clear();
		this._names.length = 0;
		this._chunks.length = 0;
		this._chunk = new Float64Array( 0 );
		this._at = 0;
		this._count = 0;
		this._truncated = false;
		this._recording = true;
	}

	/**
	 * Ends the recording and hands over what it has (the recorder keeps
	 * nothing).
	 */
	public Stop(): FThreadTrace {
		if ( this._waits.size > 0 ) {
			const end = this._now();

			for ( const [name, begin] of this._waits ) {
				this.Wait( name, begin, end );
			}
		}
		this._recording = false;
		const events = new Float64Array( this._count * TraceStride );
		let offset = 0;

		for ( const chunk of this._chunks ) {
			const length = chunk === this._chunk ? this._at : chunk.length;

			events.set( chunk.subarray( 0, length ), offset );
			offset += length;
		}
		const trace: FThreadTrace = {
			Thread: this._thread,
			Names: [...this._names],
			Events: events,
			Truncated: this._truncated,
		};

		this.Start();
		this._recording = false;
		return trace;
	}

	/** Work from begin to end (this thread's clock). */
	public Span( name: string, begin: number, end: number ): void {
		this.PushInternal( ETraceKind.Span, name, begin, end - begin );
	}

	/** The thread waited from begin to end, for what the name says. */
	public Wait( name: string, begin: number, end: number ): void {
		this.PushInternal( ETraceKind.Wait, name, begin, end - begin );
	}

	/** Record observed admission states, closing unfinished waits at Stop. */
	public SetWaiting( name: string, waiting: boolean, at?: number ): void {
		if ( !this._recording ) {
			return;
		}
		const begin = this._waits.get( name );

		if ( waiting ) {
			if ( begin === undefined ) {
				this._waits.set( name, at ?? this._now() );
			}
		} else if ( begin !== undefined ) {
			this.Wait( name, begin, at ?? this._now() );
			this._waits.delete( name );
		}
	}

	/** A frame of this thread's loop, from begin to end. */
	public Frame( begin: number, end: number ): void {
		this.PushInternal( ETraceKind.Frame, "Frame", begin, end - begin );
	}

	public Counter( name: string, value: number, at = this._now() ): void {
		this.PushInternal( ETraceKind.Counter, name, at, value );
	}

	public Mark( name: string, at = this._now() ): void {
		this.PushInternal( ETraceKind.Mark, name, at, 0 );
	}

	/** An error: its message, then its stack's lines. */
	public Error( text: string, at = this._now() ): void {
		this.PushInternal( ETraceKind.Error, text, at, 0 );
	}

	private PushInternal(
		kind: ETraceKind,
		name: string,
		at: number,
		value: number,
	): void {
		if ( !this._recording ) {
			return;
		}
		if ( this._count >= this._maxEvents ) {
			this._truncated = true;
			return;
		}
		if ( this._at === this._chunk.length ) {
			this._chunk = new Float64Array( this._chunkEvents * TraceStride );
			this._chunks.push( this._chunk );
			this._at = 0;
		}
		let id = this._ids.get( name );

		if ( id === undefined ) {
			id = this._names.length;
			this._ids.set( name, id );
			this._names.push( name );
		}
		const chunk = this._chunk;

		chunk[this._at] = kind;
		chunk[this._at + 1] = id;
		chunk[this._at + 2] = this._origin + at;
		chunk[this._at + 3] = value;
		this._at += TraceStride;
		this._count++;
	}
}

/** This thread's recorder (each worker names its thread when it starts). */
export const Trace = new CSTraceRecorder( "Main" );

/** @deprecated Use ETraceKind. */
export { ETraceKind as TraceKind };

/** @deprecated Use FThreadTrace. */
export type { FThreadTrace as ThreadTrace };

/** @deprecated Use CSTraceRecorder. */
export { CSTraceRecorder as TraceRecorder };
