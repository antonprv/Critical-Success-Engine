// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import {
	CSCancellationToken, CSCancellationTokenSource, CSOperationCanceledError,
	CSPlayerLoop, CSTaskCompletionSource, ETaskStatus, PlayerLoop, CSTask,
	CancellationToken as LegacyCancellationToken,
	CancellationTokenSource as LegacyCancellationTokenSource,
	OperationCanceledError as LegacyOperationCanceledError,
	TaskCompletionSource as LegacyTaskCompletionSource,
	Task as LegacyTask,
	TaskStatus as LegacyTaskStatus,
} from "../Source/Index.ts";

it( "uses the canonical name for the frame clock", () => {
	expect( PlayerLoop ).toBe( CSPlayerLoop );
	expect( CSPlayerLoop.name ).toBe( "CSPlayerLoop" );
} );

it( "uses canonical names for task completion and cancellation", () => {
	expect( LegacyTaskCompletionSource ).toBe( CSTaskCompletionSource );
	expect( LegacyCancellationToken ).toBe( CSCancellationToken );
	expect( LegacyCancellationTokenSource ).toBe( CSCancellationTokenSource );
	expect( LegacyOperationCanceledError ).toBe( CSOperationCanceledError );
	expect( CSTaskCompletionSource.name ).toBe( "CSTaskCompletionSource" );
	expect( CSCancellationToken.name ).toBe( "CSCancellationToken" );
	expect( CSCancellationTokenSource.name )
		.toBe( "CSCancellationTokenSource" );
	expect( CSOperationCanceledError.name ).toBe( "CSOperationCanceledError" );
	expect( new CSOperationCanceledError().name )
		.toBe( "OperationCanceledError" );
} );

it( "exports the canonical task status with the established alias", () => {
	expect( ETaskStatus.Succeeded ).toBe( LegacyTaskStatus.Succeeded );
	expect( ETaskStatus.Pending ).toBe( LegacyTaskStatus.Pending );
	expect( ETaskStatus.Faulted ).toBe( LegacyTaskStatus.Faulted );
	expect( ETaskStatus.Canceled ).toBe( LegacyTaskStatus.Canceled );
} );

describe( "Task: a Promise to everything that expects one", () => {
	it( "uses the canonical constructor name and keeps the Task brand", () => {
		expect( LegacyTask ).toBe( CSTask );
		expect( CSTask.name ).toBe( "CSTask" );
		expect( String( CSTask.CompletedTask ) ).toBe( "[object Task]" );
		expect( new CSTaskCompletionSource().Task ).toBeInstanceOf( CSTask );
	} );

	it( "routes canonical completion through the established hooks", () => {
		const task = new CSTask<number>();
		const settle = vi.spyOn( task, "_Settle" );
		const adopt = vi.spyOn( task, "_Adopt" );

		task.Adopt( 42 );

		expect( adopt ).toHaveBeenCalledWith( 42 );
		expect( settle ).toHaveBeenCalledWith(
			ETaskStatus.Succeeded, 42, undefined,
		);

		const source = new CSCancellationTokenSource();
		const cancel = vi.spyOn( source.Token, "_Cancel" );
		source.Cancel();
		expect( cancel ).toHaveBeenCalledTimes( 1 );
	} );

	it(
		"is awaited, and a Promise API takes it (all, race, resolve, then "
			+ "chains)",
		async () => {
			const source = new CSTaskCompletionSource<number>();
			setTimeout( () => source.TrySetResult( 41 ), 0 );
			expect( await source.Task ).toBe( 41 );

			// assignable where a Promise is expected
			const asPromise: Promise<number> = CSTask.FromResult( 2 );
			expect( await Promise.all( [asPromise, CSTask.FromResult( 3 )] ) )
				.toEqual( [2, 3] );
			expect(
				await Promise.race(
					[new CSTask<number>(), CSTask.FromResult( 7 )],
				),
			).toBe( 7 );
			expect( await Promise.resolve( CSTask.FromResult( "x" ) ) )
				.toBe( "x" );
			expect(
				await CSTask.FromResult( 1 ).then( ( v ) => v + 1 )
					.then( ( v ) => CSTask.FromResult( v * 10 ) ),
			).toBe( 20 );
			expect( String( CSTask.CompletedTask ) ).toBe( "[object Task]" );
		},
	);

	it(
		"rejects like a Promise: catch, finally, rethrow, await throws",
		async () => {
			const failed = CSTask.FromError<number>( new Error( "nope" ) );
			await expect( failed ).rejects.toThrow( "nope" );
			expect( await failed.catch( ( e: Error ) => e.message ) )
				.toBe( "nope" );
			const finished = vi.fn();
			await expect( failed.finally( finished ) ).rejects
				.toThrow( "nope" );
			expect( finished ).toHaveBeenCalled();
			expect( await CSTask.FromResult( 5 ).finally( finished ) )
				.toBe( 5 );
			await expect( CSTask.FromResult( 1 ).then( () => {
				throw new Error( "inside" );
			} ) ).rejects.toThrow( "inside" );
			await expect( failed.then( ( v ) => v, ( e: Error ) => {
				throw new Error( `again: ${ e.message }` );
			} ) ).rejects.toThrow( "again: nope" );
			// a then without handlers passes the outcome through
			expect( await CSTask.FromResult( 9 ).then() ).toBe( 9 );
			await expect( failed.then() ).rejects.toThrow( "nope" );
			// a finally that throws replaces the outcome
			await expect( CSTask.FromResult( 1 ).finally( () => {
				throw new Error( "finally" );
			} ) ).rejects.toThrow( "finally" );
		},
	);

	it(
		"Task.From adopts a Promise (or any thenable); a Task is returned as "
			+ "is",
		async () => {
			expect( await CSTask.From( Promise.resolve( 3 ) ) ).toBe( 3 );
			await expect(
				CSTask.From( Promise.reject( new Error( "p" ) ) ),
			).rejects
				.toThrow( "p" );
			const task = CSTask.FromResult( 1 );
			expect( CSTask.From( task ) ).toBe( task );
			expect( await CSTask.From( 8 ) ).toBe( 8 );
		},
	);
} );

describe( "Task: what a Promise can't do", () => {
	it(
		"continuations run as soon as it completes, synchronously - no "
			+ "microtask",
		() => {
			const source = new CSTaskCompletionSource<string>();
			const got: string[] = [];
			source.Task.OnCompleted(
				( task ) => got.push( `first ${ task.Result }` ),
			);
			source.Task.OnCompleted(
				( task ) => got.push( `second ${ task.Result }` ),
			);
			source.TrySetResult( "done" );
			expect( got ).toEqual( ["first done", "second done"] );
			// on a completed task: right away
			source.Task.OnCompleted( () => got.push( "late" ) );
			expect( got.at( -1 ) ).toBe( "late" );
			// a then on a completed task runs synchronously too
			let ran = false;
			void CSTask.FromResult( 1 ).then( () => {
				ran = true;
			} );
			expect( ran ).toBe( true );
		},
	);

	it( "tells its state, its result and its error without awaiting", () => {
		const source = new CSTaskCompletionSource<number>();
		expect( source.Task.Status ).toBe( ETaskStatus.Pending );
		expect( source.Task.IsCompleted ).toBe( false );
		expect( () => source.Task.Result ).toThrow( "not completed" );
		expect( source.TrySetResult( 4 ) ).toBe( true );
		expect( source.TrySetResult( 5 ) ).toBe( false ); // once only
		expect( source.TrySetError( new Error() ) ).toBe( false );
		expect( source.Task.Status ).toBe( ETaskStatus.Succeeded );
		expect( source.Task.Result ).toBe( 4 );

		const failed = CSTask.FromError( new Error( "bad" ) );
		expect( failed.Status ).toBe( ETaskStatus.Faulted );
		expect( ( failed.Error as Error ).message ).toBe( "bad" );
		expect( () => failed.Result ).toThrow( "bad" );
		failed.catch( () => {
		} );
	} );

	it( "WhenAll and WhenAny, of tasks and promises", async () => {
		expect(
			await CSTask.WhenAll(
				[CSTask.FromResult( 1 ), Promise.resolve( 2 ), 3],
			),
		).toEqual( [1, 2, 3] );
		expect( await CSTask.WhenAll( [] ) ).toEqual( [] );
		await expect(
			CSTask.WhenAll(
				[
					CSTask.FromResult( 1 ),
					CSTask.FromError( new Error( "one" ) ),
				],
			),
		).rejects.toThrow( "one" );
		const slow = new CSTaskCompletionSource<string>();
		expect(
			await CSTask.WhenAny( [slow.Task, CSTask.FromResult( "fast" )] ),
		)
			.toBe( "fast" );
		await expect(
			CSTask.WhenAny(
				[CSTask.FromError( new Error( "first" ) ), slow.Task],
			),
		).rejects.toThrow( "first" );
		slow.TrySetResult( "late" ); // nobody minds any more
	} );
} );

describe( "cancellation", () => {
	it(
		"a token says when it is canceled, runs what registered, once; a "
			+ "canceled task rejects with OperationCanceledError",
		async () => {
			const tokens = new CSCancellationTokenSource();
			const token = tokens.Token;
			const heard = vi.fn();
			const registration = token.Register( heard );
			const removed = vi.fn();
			token.Register( removed ).Dispose();
			expect( token.IsCancellationRequested ).toBe( false );
			expect( () => token.ThrowIfCancellationRequested() ).not.toThrow();
			tokens.Cancel();
			tokens.Cancel();
			expect( heard ).toHaveBeenCalledTimes( 1 );
			expect( removed ).not.toHaveBeenCalled();
			registration.Dispose();
			expect( token.IsCancellationRequested ).toBe( true );
			expect( () => token.ThrowIfCancellationRequested() )
				.toThrow( CSOperationCanceledError );
			// registering after the fact runs at once
			const late = vi.fn();
			token.Register( late ).Dispose();
			expect( late ).toHaveBeenCalled();

			const source = new CSTaskCompletionSource<number>( token );
			expect( source.Task.Status ).toBe( ETaskStatus.Canceled );
			await expect( source.Task ).rejects
				.toBeInstanceOf( CSOperationCanceledError );
			expect( CSCancellationToken.None.IsCancellationRequested )
				.toBe( false );
			expect( CSTask.FromCanceled().Status ).toBe( ETaskStatus.Canceled );
			CSTask.FromCanceled().catch( () => {
			} );
		},
	);

	it(
		"a source canceled while pending cancels its task; TrySetCanceled says "
			+ "if it did",
		async () => {
			const tokens = new CSCancellationTokenSource();
			const source = new CSTaskCompletionSource<number>( tokens.Token );
			tokens.Cancel();
			await expect( source.Task ).rejects.toThrow( "canceled" );
			expect( source.TrySetCanceled() ).toBe( false );
			const plain = new CSTaskCompletionSource<number>();
			expect( plain.TrySetCanceled() ).toBe( true );
			plain.Task.catch( () => {
			} );
		},
	);
} );

describe( "the player loop: waiting in frames and game time", () => {
	it(
		"NextFrame, DelayFrames and Delay complete on the loop's ticks, in "
			+ "game seconds",
		() => {
			const loop = new CSPlayerLoop();
			const next = CSTask.NextFrame( CSCancellationToken.None, loop );
			const three = CSTask.DelayFrames(
				3, CSCancellationToken.None, loop,
			);
			const second = CSTask.Delay( 1, CSCancellationToken.None, loop );
			const now = CSTask.DelayFrames( 0, CSCancellationToken.None, loop );
			expect( now.IsCompleted ).toBe( true );
			expect( loop.Pending ).toBe( 3 );
			loop.Tick( 0.4 );
			expect( next.IsCompleted ).toBe( true );
			expect( three.IsCompleted ).toBe( false );
			loop.Tick( 0.4 );
			loop.Tick( 0.4 );
			expect( three.IsCompleted ).toBe( true );
			expect( second.IsCompleted ).toBe( true );
			expect( loop.Pending ).toBe( 0 );
			expect( loop.Frame ).toBe( 3 );
			expect( loop.Time ).toBeCloseTo( 1.2 );
		},
	);

	it(
		"a canceled wait stops waiting and rejects; tasks made during a tick "
			+ "wait for the next",
		async () => {
			const loop = new CSPlayerLoop();
			const tokens = new CSCancellationTokenSource();
			const wait = CSTask.Delay( 10, tokens.Token, loop );
			let chained: CSTask | null = null;
			const first = CSTask.NextFrame( CSCancellationToken.None, loop );
			first.OnCompleted( () => {
				chained = CSTask.NextFrame( CSCancellationToken.None, loop );
			} );
			loop.Tick( 0.1 );
			expect( chained!.IsCompleted ).toBe( false );
			loop.Tick( 0.1 );
			expect( chained!.IsCompleted ).toBe( true );
			tokens.Cancel();
			await expect( wait ).rejects
				.toBeInstanceOf( CSOperationCanceledError );
			// the canceled wait doesn't count, though it is still listed
			expect( loop.Pending ).toBe( 0 );
			loop.Tick( 20 );
			expect( loop.Pending ).toBe( 0 );
			// an already canceled token: canceled at once
			expect( CSTask.NextFrame( tokens.Token, loop ).Status )
				.toBe( ETaskStatus.Canceled );
			CSTask.NextFrame( tokens.Token, loop ).catch( () => {
			} );
		},
	);

	it( "the default loop is the one the engine ticks", () => {
		const next = CSTask.NextFrame();
		CSPlayerLoop.Default.Tick( 1 / 60 );
		expect( next.IsCompleted ).toBe( true );
		expect( CSTask.Delay( 0 ).IsCompleted ).toBe( true );
	} );
} );
