// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System;
using System.Collections.Generic;

namespace CSEngine.Messaging
{
	/// <summary>
	/// A value that says when it changes (the twin of Source/ReactiveProperty.ts): a subscriber gets the current value at
	/// once, then every change; an equal value is not a change. <see cref="PublishTo"/> also puts the changes on a tag.
	/// </summary>
	public class ReactiveProperty<TValue> : IDisposable
	{
		private TValue _value;
		private readonly List<Action<TValue>> _handlers = new();
		private Action<TValue>? _publish;

		public ReactiveProperty( TValue value )
		{
			_value = value;
		}

		public TValue Value
		{
			get => _value;
			set
			{
				if ( EqualityComparer<TValue>.Default.Equals( value, _value ) )
				{
					return;
				}
				_value = value;
				foreach ( Action<TValue> handler in _handlers.ToArray() )
				{
					handler( value );
				}
				_publish?.Invoke( value );
			}
		}

		public IDisposable Subscribe( Action<TValue> handler ) => Observe().Subscribe( handler );

		public Observable<TValue> Observe() => Observable.From<TValue>( next =>
		{
			_handlers.Add( next );
			next( _value );
			return () => _handlers.Remove( next );
		} );

		/// <summary>Publishes every change on <paramref name="tag"/> of <paramref name="stream"/>; returns this.</summary>
		public ReactiveProperty<TValue> PublishTo( DataStream stream, string tag )
		{
			_publish = value => stream.Publish( tag, value );
			return this;
		}

		public void Dispose()
		{
			_publish = null;
			_handlers.Clear();
		}
	}

	/// <summary>A value that notifies subscribers of changes.</summary>
	public sealed class CSReactiveProperty<TValue> : ReactiveProperty<TValue>
	{
		public CSReactiveProperty( TValue value ) : base( value )
		{
		}
	}
}