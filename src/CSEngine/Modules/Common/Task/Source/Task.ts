// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// Tasks: the engine's alternative to Promises, after Cysharp's UniTask. A Task
// is a Promise to everything that expects one (await, Promise.all, a function
// typed to return a Promise), and on top of that:
//  - its continuations run the moment it completes, synchronously: no
//    microtask hop, no Promise allocated per step (OnCompleted is ~7x cheaper
//    than Promise.then in V8; awaiting a Task costs what awaiting a Promise
//    does);
//  - its state, result and error can be read without awaiting;
//  - it can wait in frames and game time (the engine's PlayerLoop), not timers;
//  - it can be canceled (CancellationToken).

export const enum ETaskStatus {
	Pending = 0,
	Succeeded = 1,
	Faulted = 2,
	Canceled = 3,
}

/** @deprecated Use ETaskStatus. */
export { ETaskStatus as TaskStatus };

/** What a canceled task rejects with. */
export class CSOperationCanceledError extends Error {
	public constructor( message = "The operation was canceled" ) {
		super( message );
		this.name = "OperationCanceledError";
	}
}

type TTaskContinuation<T> = ( task: CSTask<T> ) => void;

function IsThenable( value: unknown ): value is PromiseLike<unknown> {
	return value !== null
		&& ( typeof value === "object" || typeof value === "function" )
		&& typeof ( value as { then?: unknown; } ).then === "function";
}

export class CSTask<T = void> implements Promise<T> {
	private _status = ETaskStatus.Pending;

	private _value: T | undefined = undefined;

	private _error: unknown = undefined;

	// the first continuation needs no array (most tasks have one)
	private _first: TTaskContinuation<T> | null = null;

	private _rest: TTaskContinuation<T>[] | null = null;

	public get [Symbol.toStringTag](): string {
		return "Task";
	}

	public get Status(): ETaskStatus {
		return this._status;
	}

	public get IsCompleted(): boolean {
		return this._status !== ETaskStatus.Pending;
	}

	/**
	 * The value it succeeded with; throws its error if it failed, and if it is
	 * still pending.
	 */
	public get Result(): T {
		if ( this._status === ETaskStatus.Succeeded ) {
			return this._value as T;
		}
		if ( this._status === ETaskStatus.Pending ) {
			throw new Error( "The task has not completed" );
		}
		throw this._error;
	}

	/** Why it failed (or was canceled); undefined otherwise. */
	public get Error(): unknown {
		return this._error;
	}

	/**
	 * Runs `continuation` when it completes (now, if it has): synchronously,
	 * with the task.
	 */
	public OnCompleted( continuation: TTaskContinuation<T> ): void {
		if ( this._status !== ETaskStatus.Pending ) {
			continuation( this );
		}
		else if ( !this._first ) {
			this._first = continuation;
		}
		else {
			( this._rest ??= [] ).push( continuation );
		}
	}

	public then<TResult1 = T, TResult2 = never>(
		onFulfilled?: ( ( value: T ) => TResult1 | PromiseLike<TResult1> )
			| null,
		// (any, as Promise's own: a handler may name the error's type)
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		onRejected?: ( ( reason: any ) => TResult2 | PromiseLike<TResult2> )
			| null,
	): CSTask<TResult1 | TResult2> {
		const next = new CSTask<TResult1 | TResult2>();

		this.OnCompleted( ( task ) => {
			const handler = task._status === ETaskStatus.Succeeded
				? onFulfilled
				: onRejected;

			if ( !handler ) {
				next.Settle( task._status, task._value, task._error );
				return;
			}
			try {
				next.Adopt(
					( handler as ( value: unknown ) => unknown )(
						task._status === ETaskStatus.Succeeded
							? task._value
							: task._error,
					),
				);
			}
			catch ( error ) {
				next.Settle( ETaskStatus.Faulted, undefined, error );
			}
		} );
		return next;
	}

	public catch<TResult = never>(
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		onRejected?: ( ( reason: any ) => TResult | PromiseLike<TResult> )
			| null,
	): CSTask<T | TResult> {
		return this.then( undefined, onRejected );
	}

	/**
	 * Runs `onFinally` either way (awaiting what it returns); keeps the outcome
	 * unless it throws.
	 */
	public finally( onFinally?: ( () => void ) | null ): CSTask<T> {
		return this.then(
			( value ) => CSTask.From( onFinally?.() ).then( () => value ),
			( error ) => CSTask.From( onFinally?.() ).then( () => {
				throw error;
			} ),
		);
	}

	/**
	 * Completes it (once; later calls are ignored), running the continuations.
	 * The engine's sources call this (TaskCompletionSource); returns whether it
	 * did.
	 */
	public Settle( status: ETaskStatus, value: unknown, error: unknown ): boolean {
		return this._Settle( status, value, error );
	}

	/** @deprecated Use Settle. */
	public _Settle(
		status: ETaskStatus,
		value: unknown,
		error: unknown,
	): boolean {
		if ( this._status !== ETaskStatus.Pending ) {
			return false;
		}
		this._status = status;
		this._value = value as T;
		this._error = error;
		const first = this._first;
		const rest = this._rest;
		this._first = null;
		this._rest = null;
		first?.( this );
		if ( rest ) {
			for ( const continuation of rest ) {
				continuation( this );
			}
		}
		return true;
	}

	/** Completes it with a value, or with what a thenable settles to. */
	public Adopt( value: unknown ): void {
		this._Adopt( value );
	}

	/** @deprecated Use Adopt. */
	public _Adopt( value: unknown ): void {
		if ( !IsThenable( value ) ) {
			this.Settle( ETaskStatus.Succeeded, value, undefined );
		}
		else if ( value instanceof CSTask ) {
			( value as CSTask<unknown> ).OnCompleted(
				( task ) => this.Settle(
					task._status,
					task._value,
					task._error,
				),
			);
		}
		else {
			value.then(
				( result ) => this.Settle(
					ETaskStatus.Succeeded,
					result,
					undefined,
				),
				( error: unknown ) => this.Settle(
					ETaskStatus.Faulted,
					undefined,
					error,
				),
			);
		}
	}

	//#region Making tasks

	public static FromResult<T>( value: T ): CSTask<T> {
		const task = new CSTask<T>();
		task.Settle( ETaskStatus.Succeeded, value, undefined );
		return task;
	}

	public static FromError<T = never>( error: unknown ): CSTask<T> {
		const task = new CSTask<T>();
		task.Settle( ETaskStatus.Faulted, undefined, error );
		return task;
	}

	public static FromCanceled<T = never>(): CSTask<T> {
		const task = new CSTask<T>();
		task.Settle(
			ETaskStatus.Canceled,
			undefined,
			new CSOperationCanceledError(),
		);
		return task;
	}

	/** A completed task (shared: a completed task never changes). */
	public static readonly CompletedTask: CSTask = CSTask.FromResult<void>(
		undefined,
	);

	/**
	 * A task of a value, a Promise or any thenable; a Task is returned as it
	 * is.
	 */
	public static From<T>( value: T | PromiseLike<T> ): CSTask<T> {
		if ( value instanceof CSTask ) {
			return value as CSTask<T>;
		}
		const task = new CSTask<T>();
		task.Adopt( value );
		return task;
	}

	/** Every value, in order, once all succeed; the first failure fails it. */
	public static WhenAll<T extends readonly unknown[] | []>(
		items: T,
	): CSTask<{ -readonly [P in keyof T]: Awaited<T[P]> }>;
	public static WhenAll<T>(
		items: Iterable<T | PromiseLike<T>>,
	): CSTask<T[]>;
	public static WhenAll<T>(
		items: Iterable<T | PromiseLike<T>>,
	): CSTask<T[]> {
		const tasks = [...items].map( ( item ) => CSTask.From( item ) );
		const all = new CSTask<T[]>();
		const values = new Array<T>( tasks.length );
		let left = tasks.length;

		if ( left === 0 ) {
			all.Settle( ETaskStatus.Succeeded, values, undefined );
		}
		tasks.forEach( ( task, index ) => task.OnCompleted( ( done ) => {
			if ( done._status !== ETaskStatus.Succeeded ) {
				all.Settle( done._status, undefined, done._error );
				return;
			}
			values[index] = done._value as T;
			if ( --left === 0 ) {
				all.Settle( ETaskStatus.Succeeded, values, undefined );
			}
		} ) );
		return all;
	}

	/** The outcome of the first to complete. */
	public static WhenAny<T>( items: Iterable<T | PromiseLike<T>> ): CSTask<T> {
		const any = new CSTask<T>();

		for ( const item of items ) {
			CSTask.From( item )
				.OnCompleted(
					( done ) => any.Settle(
						done._status,
						done._value,
						done._error,
					),
				);
		}
		return any;
	}

	/** Completes on the loop's next frame. */
	public static NextFrame(
		token: CSCancellationToken = CSCancellationToken.None,
		loop: CSPlayerLoop = CSPlayerLoop.Default,
	): CSTask {
		return loop.Wait( 1, 0, token );
	}

	/** Completes after `frames` of the loop's frames (0: now). */
	public static DelayFrames(
		frames: number,
		token: CSCancellationToken = CSCancellationToken.None,
		loop: CSPlayerLoop = CSPlayerLoop.Default,
	): CSTask {
		return loop.Wait( frames, 0, token );
	}

	/** Completes after `seconds` of the loop's (game) time (0: now). */
	public static Delay(
		seconds: number,
		token: CSCancellationToken = CSCancellationToken.None,
		loop: CSPlayerLoop = CSPlayerLoop.Default,
	): CSTask {
		return loop.Wait( 0, seconds, token );
	}

	//#endregion
}

/** Something to stop: a registration. Disposing twice is harmless. */
export interface ITaskCancellationRegistration {
	Dispose(): void;
}

/** @deprecated Use ITaskCancellationRegistration. */
export type { ITaskCancellationRegistration as Disposable };

/**
 * Asks an operation to stop; it says whether it was asked, and runs what
 * registered when it is.
 */
export class CSCancellationToken {
	/** A token never canceled. */
	public static readonly None = new CSCancellationToken();

	private _canceled = false;

	private readonly _callbacks = new Set<() => void>();

	public get IsCancellationRequested(): boolean {
		return this._canceled;
	}

	public ThrowIfCancellationRequested(): void {
		if ( this._canceled ) {
			throw new CSOperationCanceledError();
		}
	}

	/**
	 * Runs `callback` when it is canceled (now, if it is); Dispose to stop
	 * listening.
	 */
	public Register( callback: () => void ): ITaskCancellationRegistration {
		if ( this._canceled ) {
			callback();
			return { Dispose: () => {
			} };
		}
		this._callbacks.add( callback );
		return { Dispose: () => this._callbacks.delete( callback ) };
	}

	/** Called by its CancellationTokenSource. */
	public CancelFromSource(): void {
		this._Cancel();
	}

	/** @deprecated Use CancelFromSource. */
	public _Cancel(): void {
		if ( this._canceled ) {
			return;
		}
		this._canceled = true;
		const callbacks = [...this._callbacks];
		this._callbacks.clear();
		for ( const callback of callbacks ) {
			callback();
		}
	}
}

export class CSCancellationTokenSource {
	public readonly Token = new CSCancellationToken();

	public Cancel(): void {
		this.Token.CancelFromSource();
	}
}

/**
 * Makes a task and completes it from outside (what
 * `new Promise( ( resolve, reject ) => ... )` does).
 */
export class CSTaskCompletionSource<T = void> {
	public readonly Task = new CSTask<T>();

	private readonly _registration: ITaskCancellationRegistration | null = null;

	/**
	 * A token that, when canceled, cancels the task (if it is still pending).
	 */
	public constructor(
		token: CSCancellationToken = CSCancellationToken.None,
	) {
		if ( token !== CSCancellationToken.None ) {
			this._registration = token.Register( () => this.TrySetCanceled() );
		}
	}

	public TrySetResult( value: T ): boolean {
		return this.CompleteIfSettledInternal(
			this.Task.Settle( ETaskStatus.Succeeded, value, undefined ),
		);
	}

	public TrySetError( error: unknown ): boolean {
		return this.CompleteIfSettledInternal(
			this.Task.Settle( ETaskStatus.Faulted, undefined, error ),
		);
	}

	public TrySetCanceled(): boolean {
		return this.CompleteIfSettledInternal(
			this.Task.Settle(
				ETaskStatus.Canceled,
				undefined,
				new CSOperationCanceledError(),
			),
		);
	}

	private CompleteIfSettledInternal( settled: boolean ): boolean {
		if ( settled ) {
			this._registration?.Dispose();
		}
		return settled;
	}
}

interface FTaskWaiter {
	Frame: number;
	Time: number;
	Source: CSTaskCompletionSource;
}

/**
 * The engine's frame clock for tasks (UniTask's PlayerLoop): Tick( dt ) once a
 * rendered frame advances frames and game time and completes the waits that
 * are due. The game logic runtime ticks the default one.
 */
export class CSPlayerLoop {
	public static readonly Default = new CSPlayerLoop();

	private _frame = 0;

	private _time = 0;

	private _waiters: FTaskWaiter[] = [];

	/** Frames ticked so far. */
	public get Frame(): number {
		return this._frame;
	}

	/** Game seconds ticked so far. */
	public get Time(): number {
		return this._time;
	}

	/** Waits not completed yet. */
	public get Pending(): number {
		return this._waiters.reduce(
			( count, waiter ) => count + ( waiter.Source.Task.IsCompleted
				? 0
				: 1 ),
			0,
		);
	}

	public Tick( dt: number ): void {
		this._frame++;
		this._time += dt;
		// waits made by continuations below wait for the next tick
		const due = this._waiters;
		this._waiters = [];
		for ( const waiter of due ) {
			if ( waiter.Source.Task.IsCompleted ) {
				continue;
			}
			if ( this._frame >= waiter.Frame
				&& this._time >= waiter.Time - 1e-9 ) {
				waiter.Source.TrySetResult();
			}
			else {
				this._waiters.push( waiter );
			}
		}
	}

	/**
	 * A task that completes once `frames` frames and `seconds` of game time
	 * have passed.
	 */
	public Wait(
		frames: number,
		seconds: number,
		token: CSCancellationToken,
	): CSTask {
		const source = new CSTaskCompletionSource( token );

		if ( !source.Task.IsCompleted ) {
			if ( frames <= 0 && seconds <= 0 ) {
				source.TrySetResult();
			}
			else {
				this._waiters.push(
					{
						Frame: this._frame + frames,
						Time: this._time + seconds,
						Source: source,
					},
				);
			}
		}
		return source.Task;
	}
}

/** @deprecated Use CSPlayerLoop. */
export { CSPlayerLoop as PlayerLoop };

/** @deprecated Use CSTaskCompletionSource. */
export { CSTaskCompletionSource as TaskCompletionSource };

/** @deprecated Use CSCancellationToken. */
export { CSCancellationToken as CancellationToken };

/** @deprecated Use CSCancellationTokenSource. */
export { CSCancellationTokenSource as CancellationTokenSource };

/** @deprecated Use CSOperationCanceledError. */
export { CSOperationCanceledError as OperationCanceledError };

/** @deprecated Use CSTask. */
export { CSTask as Task };
