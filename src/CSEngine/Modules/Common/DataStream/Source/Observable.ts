// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Something to stop: a subscription, a link. Disposing twice is harmless. */
export interface IDisposable {
	Dispose(): void;
}

type TObserverNext<T> = ( value: T ) => void;
type IObserverError = ( error: unknown ) => void;
type TObservableProducer<T> = ( next: TObserverNext<T>, error: IObserverError ) => () => void;

/** A subscription that runs its teardown once. */
export class CSSubscription implements IDisposable {
	private _teardown: ( () => void ) | null;

	public constructor( teardown: () => void ) {
		this._teardown = teardown;
	}

	public get Disposed(): boolean {
		return this._teardown === null;
	}

	public Dispose(): void {
		const teardown = this._teardown;
		this._teardown = null;
		teardown?.();
	}
}

const Rethrow: IObserverError = ( error ) => {
	throw error;
};

/**
 * A stream of values in the manner of R3 (Cysharp's Rx for games): operators
 * build a chain of plain functions on Subscribe - no subjects, no schedulers,
 * nothing allocated per value. Values arrive synchronously.
 */
export class CSObservable<T> {
	private readonly _produce: TObservableProducer<T>;

	private constructor( produce: TObservableProducer<T> ) {
		this._produce = produce;
	}

	/**
	 * Values from any source: `subscribe(next)` starts it and returns what
	 * stops it.
	 */
	public static From<T>(
		subscribe: ( next: TObserverNext<T> ) => () => void,
	): CSObservable<T> {
		return new CSObservable<T>( ( next ) => subscribe( next ) );
	}

	/** Every value of every source, as they come. */
	public static Merge<T>( ...sources: CSObservable<T>[] ): CSObservable<T> {
		return new CSObservable<T>( ( next, error ) => {
			const teardowns = sources.map(
				( source ) => source._produce( next, error ),
			);

			return () => teardowns.forEach( ( teardown ) => teardown() );
		} );
	}

	/**
	 * Starts receiving. An exception in an operator or in `next` goes to
	 * `error`, or is thrown when there is none.
	 */
	public Subscribe( next: TObserverNext<T>, error: IObserverError = Rethrow ): CSSubscription {
		const guarded: TObserverNext<T> = ( value ) => {
			try {
				next( value );
			}
			catch ( e ) {
				error( e );
			}
		};

		return new CSSubscription( this._produce( guarded, error ) );
	}

	public Where( predicate: ( value: T ) => boolean ): CSObservable<T> {
		return this.PipeInternal( ( value, next ) => {
			if ( predicate( value ) ) {
				next( value );
			}
		} );
	}

	public Select<R>( selector: ( value: T ) => R ): CSObservable<R> {
		return this.PipeInternal<R>( ( value, next ) => next( selector( value ) ) );
	}

	/** Drops values equal (Object.is) to the one before. */
	public DistinctUntilChanged(): CSObservable<T> {
		return new CSObservable<T>( ( next, error ) => {
			let has = false;
			let last: T | undefined;

			return this.PipeInternal<T>( ( value, emit ) => {
				if ( !has || !Object.is( value, last ) ) {
					has = true;
					last = value;
					emit( value );
				}
			} )._produce( next, error );
		} );
	}

	public Skip( count: number ): CSObservable<T> {
		return new CSObservable<T>( ( next, error ) => {
			let skipped = 0;

			return this._produce( ( value ) => {
				if ( skipped < count ) {
					skipped++;
				}
				else {
					next( value );
				}
			}, error );
		} );
	}

	/** The first `count` values, then lets go of the source. */
	public Take( count: number ): CSObservable<T> {
		return new CSObservable<T>( ( next, error ) => {
			let taken = 0;
			let teardown: ( () => void ) | null = null;
			let ended = count <= 0;

			const end = () => {
				ended = true;
				teardown?.();
				teardown = null;
			};

			if ( ended ) {
				return () => {
				};
			}
			const stop = this._produce( ( value ) => {
				if ( ended ) {
					return;
				}
				taken++;
				next( value );
				if ( taken >= count ) {
					end();
				}
			}, error );

			if ( ended ) {
				// the source delivered `count` values while subscribing
				stop();
			}
			else {
				teardown = stop;
			}
			return end;
		} );
	}

	/**
	 * An operator: `step` gets each value and the next stage; exceptions go to
	 * `error`.
	 */
	private PipeInternal<R>( step: ( value: T, next: TObserverNext<R> ) => void ): CSObservable<
		R
	> {
		return new CSObservable<R>(
			( next, error ) => this._produce( ( value ) => {
				try {
					step( value, next );
				}
				catch ( e ) {
					error( e );
				}
			}, error ),
		);
	}
}

/** @deprecated Use CSSubscription. */
export { CSSubscription as Subscription };

/** @deprecated Use CSObservable. */
export { CSObservable as Observable };

/** @deprecated Use IDisposable. */
export type { IDisposable as Disposable };
