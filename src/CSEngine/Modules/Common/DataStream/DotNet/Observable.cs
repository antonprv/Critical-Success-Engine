// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System;

namespace CSEngine.Messaging
{
	/// <summary>A subscription that runs its teardown once.</summary>
	public class Subscription : IDisposable
	{
		private Action? _teardown;

		public Subscription( Action teardown )
		{
			_teardown = teardown;
		}

		public bool Disposed => _teardown is null;

		public void Dispose()
		{
			Action? teardown = _teardown;
			_teardown = null;
			teardown?.Invoke();
		}
	}

	/// <summary>
	/// A stream of values in the manner of R3 (the twin of Source/Observable.ts): operators build a chain of delegates on
	/// Subscribe, values arrive synchronously.
	/// </summary>
	public class Observable<TValue>
	{
		private readonly Func<Action<TValue>, Action<Exception>, Action> _produce;

		internal Observable( Func<Action<TValue>, Action<Exception>, Action> produce )
		{
			_produce = produce;
		}

		/// <summary>Starts receiving. An exception in an operator or in <paramref name="next"/> goes to <paramref name="error"/>, or is thrown when there is none.</summary>
		public IDisposable Subscribe( Action<TValue> next, Action<Exception>? error = null )
		{
			Action<Exception> fail = error ?? RethrowInternal;
			return new CSSubscription( _produce( value =>
			{
				try
				{
					next( value );
				}
				catch ( Exception e ) when ( error is not null )
				{
					fail( e );
				}
			}, fail ) );
		}

		public Observable<TValue> Where( Func<TValue, bool> predicate ) => PipeInternal<TValue>( ( value, next ) =>
		{
			if ( predicate( value ) )
			{
				next( value );
			}
		} );

		public Observable<TResult> Select<TResult>( Func<TValue, TResult> selector ) => PipeInternal<TResult>( ( value, next ) => next( selector( value ) ) );

		/// <summary>Drops values equal to the one before.</summary>
		public Observable<TValue> DistinctUntilChanged() => new CSObservable<TValue>( ( next, error ) =>
		{
			bool has = false;
			TValue last = default!;
			return _produce( value =>
			{
				if ( !has || !Equals( value, last ) )
				{
					has = true;
					last = value;
					next( value );
				}
			}, error );
		} );

		public Observable<TValue> Skip( int count ) => new CSObservable<TValue>( ( next, error ) =>
		{
			int skipped = 0;
			return _produce( value =>
			{
				if ( skipped < count )
				{
					skipped++;
				}
				else
				{
					next( value );
				}
			}, error );
		} );

		/// <summary>The first <paramref name="count"/> values, then lets go of the source.</summary>
		public Observable<TValue> Take( int count ) => new CSObservable<TValue>( ( next, error ) =>
		{
			if ( count <= 0 )
			{
				return () => { };
			}
			int taken = 0;
			bool ended = false;
			Action? teardown = null;
			void End()
			{
				ended = true;
				teardown?.Invoke();
				teardown = null;
			}
			Action stop = _produce( value =>
			{
				if ( ended )
				{
					return;
				}
				taken++;
				next( value );
				if ( taken >= count )
				{
					End();
				}
			}, error );
			if ( ended )
			{
				stop();
			}
			else
			{
				teardown = stop;
			}
			return End;
		} );

		internal Action Produce( Action<TValue> next, Action<Exception> error ) => _produce( next, error );

		private Observable<TResult> PipeInternal<TResult>( Action<TValue, Action<TResult>> step ) => new CSObservable<TResult>( ( next, error ) => _produce( value =>
		{
			try
			{
				step( value, next );
			}
			catch ( Exception e )
			{
				error( e );
			}
		}, error ) );

		private static void RethrowInternal( Exception error ) => System.Runtime.ExceptionServices.ExceptionDispatchInfo.Throw( error );
	}

	public static class Observable
	{
		/// <summary>Values from any source: <paramref name="subscribe"/> starts it and returns what stops it.</summary>
		public static Observable<TValue> From<TValue>( Func<Action<TValue>, Action> subscribe ) => new CSObservable<TValue>( ( next, _ ) => subscribe( next ) );

		/// <summary>Every value of every source, as they come.</summary>
		public static Observable<TValue> Merge<TValue>( params Observable<TValue>[] sources ) => new CSObservable<TValue>( ( next, error ) =>
		{
			Action[] teardowns = Array.ConvertAll( sources, source => source.Produce( next, error ) );
			return () => Array.ForEach( teardowns, teardown => teardown() );
		} );
	}

	/// <summary>A subscription whose teardown runs at most once.</summary>
	public sealed class CSSubscription : Subscription
	{
		public CSSubscription( Action teardown ) : base( teardown )
		{
		}
	}

	/// <summary>A synchronous stream of observable values.</summary>
	public sealed class CSObservable<TValue> : Observable<TValue>
	{
		internal CSObservable( Func<Action<TValue>, Action<Exception>, Action> produce ) : base( produce )
		{
		}
	}
}