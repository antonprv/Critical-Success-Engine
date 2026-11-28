// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Bridge;
using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;

namespace CSEngine.Messaging
{
	/// <summary>Takes a batch from the other side: a reader over it, in place (valid during the call only).</summary>
	public delegate void BatchReceiver( SlotReader batch );

	/// <summary>
	/// The other side of a stream (TypeScript, another runtime): batches go both ways in typed areas (SlotCodec.cs: a
	/// count, then each entry's kind, tag and value), nothing encoded.
	/// </summary>
	public interface IStreamLink
	{
		/// <summary>A batch: what the writer wrote (it is written again after the call - copy what is kept).</summary>
		void Send( SlotWriter batch );

		/// <summary>Called once on connect with what takes the other side's batches.</summary>
		void OnReceive( BatchReceiver receive );
	}

	/// <summary>A link made of two delegates.</summary>
	public class DelegateLink : IStreamLink
	{
		private readonly Action<SlotWriter> _send;
		private readonly Action<BatchReceiver> _onReceive;

		public DelegateLink( Action<SlotWriter> send, Action<BatchReceiver> onReceive )
		{
			_send = send;
			_onReceive = onReceive;
		}

		public void Send( SlotWriter batch ) => _send( batch );

		public void OnReceive( BatchReceiver receive ) => _onReceive( receive );
	}

	/// <summary>
	/// Tagged messages, the twin of Source/DataStream.ts: anything publishes on a tag, anything subscribes to a tag, and
	/// none of them knows the others. <see cref="Publish{T}(DataTag{T}, T)"/> delivers synchronously; <see cref="Post{T}(string, T)"/>
	/// queues (a ring buffer) and <see cref="Flush"/> delivers the queue and sends the other side, in one batch of typed
	/// areas, the messages on tags it subscribed to. A subscriber reads a message as its own type: values cross as plain
	/// data and <see cref="MessageMapper"/> makes them the subscriber's class, struct or record.
	/// </summary>
	public class DataStream
	{
		private const DynamicallyAccessedMemberTypes Members =
			DynamicallyAccessedMemberTypes.PublicFields | DynamicallyAccessedMemberTypes.PublicProperties |
			DynamicallyAccessedMemberTypes.PublicConstructors;

		private const int Announce = 0;
		private const int Withdraw = 1;
		private const int Message = 2;

		private abstract class CSDataStreamListener
		{
			public abstract void InvokeBoxed( object? value );
		}

		private sealed class CSDataStreamListener<T> : CSDataStreamListener
		{
			public readonly Action<T> Handler;

			public CSDataStreamListener( Action<T> handler )
			{
				Handler = handler;
			}

			[UnconditionalSuppressMessage( "Trimming", "IL2091", Justification = "T is annotated where the listener is made (Subscribe)." )]
			public override void InvokeBoxed( object? value ) => Handler( value is T typed ? typed : MessageMapper.Convert<T>( value ) );
		}

		private sealed class CSDataStreamListeners
		{
			public readonly List<CSDataStreamListener?> Items = new();
			public int Live;
			public bool Dirty;
		}

		private CSDataStreamListeners?[] _listeners = new CSDataStreamListeners?[ 16 ];
		private int _delivering;
		private readonly List<CSDataStreamListeners> _dirty = new();
		private readonly Action<Exception> _onError;

		private int[] _queueTags;
		private object?[] _queueValues;
		private int _head;
		private int _count;

		private IStreamLink? _link;
		private readonly HashSet<int> _remote = new();
		// the entries for the other side, after their count
		private readonly SlotWriter _out = new( new SlotAreas() );
		private int _outCount;

		/// <param name="onError">Where exceptions thrown by subscribers go (default: the console).</param>
		/// <param name="queueCapacity">The starting size of the Post queue's ring buffer (it grows).</param>
		public DataStream( Action<Exception>? onError = null, int queueCapacity = 64 )
		{
			_onError = onError ?? ( error => Console.Error.WriteLine( $"DataStream subscriber failed: {error}" ) );
			_queueTags = new int[ queueCapacity ];
			_queueValues = new object?[ queueCapacity ];
			_out.Number( 0 );
		}

		/// <summary>Messages posted and not flushed yet.</summary>
		public int Pending => _count;

		public int SubscriberCount( string tag ) => ListenersOfInternal( DataTag.IdOf( tag ) )?.Live ?? 0;

		/// <summary>Delivers <paramref name="value"/> now to the tag's subscribers (and, at the next Flush, to the other side's).</summary>
		public void Publish<T>( DataTag<T> tag, T value )
		{
			CSDataStreamListeners? listeners = ListenersOfInternal( tag.Id );
			if ( listeners is not null && listeners.Live > 0 )
			{
				DeliverInternal( listeners, value );
			}
			if ( _remote.Contains( tag.Id ) )
			{
				EnqueueInternal( Message, tag.Name, value );
			}
		}

		public void Publish<T>( string tag, T value ) => Publish( DataTag.For<T>( tag ), value );

		/// <summary>Queues <paramref name="value"/>; <see cref="Flush"/> delivers it, in order.</summary>
		public void Post<T>( string tag, T value )
		{
			if ( _count == _queueTags.Length )
			{
				GrowQueueInternal();
			}
			int index = ( _head + _count ) % _queueTags.Length;
			_queueTags[ index ] = DataTag.IdOf( tag );
			_queueValues[ index ] = value;
			_count++;
		}

		/// <summary>Delivers the queue (messages posted meanwhile included) and sends the other side what it asked for.</summary>
		public void Flush()
		{
			while ( _count > 0 )
			{
				int id = _queueTags[ _head ];
				object? value = _queueValues[ _head ];
				_queueValues[ _head ] = null;
				_head = ( _head + 1 ) % _queueTags.Length;
				_count--;
				CSDataStreamListeners? listeners = ListenersOfInternal( id );
				if ( listeners is not null && listeners.Live > 0 )
				{
					DeliverBoxedInternal( listeners, value );
				}
				if ( _remote.Contains( id ) )
				{
					EnqueueInternal( Message, DataTag.NameOf( id ), value );
				}
			}
			if ( _link is not null && _outCount > 0 )
			{
				_out.Areas.Numbers[ 0 ] = _outCount;
				_link.Send( _out );
				ResetOutInternal();
			}
		}

		public IDisposable Subscribe<[DynamicallyAccessedMembers( Members )] T>( DataTag<T> tag, Action<T> handler )
		{
			if ( tag.Id >= _listeners.Length )
			{
				Array.Resize( ref _listeners, Math.Max( tag.Id + 1, _listeners.Length * 2 ) );
			}
			CSDataStreamListeners listeners = _listeners[ tag.Id ] ??= new CSDataStreamListeners();
			CSDataStreamListener<T> listener = new CSDataStreamListener<T>( handler );
			listeners.Items.Add( listener );
			listeners.Live++;
			if ( listeners.Live == 1 && _link is not null )
			{
				EnqueueInternal( Announce, tag.Name, null );
			}
			// (a Subscription runs this once)
			return new CSSubscription( () =>
			{
				int index = listeners.Items.IndexOf( listener );
				listeners.Live--;
				if ( _delivering > 0 )
				{
					listeners.Items[ index ] = null;
					if ( !listeners.Dirty )
					{
						listeners.Dirty = true;
						_dirty.Add( listeners );
					}
				}
				else
				{
					listeners.Items.RemoveAt( index );
				}
				if ( listeners.Live == 0 && _link is not null )
				{
					EnqueueInternal( Withdraw, tag.Name, null );
				}
			} );
		}

		public IDisposable Subscribe<[DynamicallyAccessedMembers( Members )] T>( string tag, Action<T> handler ) => Subscribe( DataTag.For<T>( tag ), handler );

		/// <summary>The tag's messages as an <see cref="Observable{T}"/>.</summary>
		public Observable<T> Observe<[DynamicallyAccessedMembers( Members )] T>( string tag ) => Observable.From<T>( next =>
		{
			IDisposable subscription = Subscribe( tag, next );
			return subscription.Dispose;
		} );

		/// <summary>Joins the other side: from now on it hears the tags it subscribes to, and this stream the ones it does.</summary>
		public void Connect( IStreamLink link )
		{
			_link = link;
			link.OnReceive( ReceiveInternal );
			for ( int id = 0; id < _listeners.Length; id++ )
			{
				if ( _listeners[ id ] is { Live: > 0 } )
				{
					EnqueueInternal( Announce, DataTag.NameOf( id ), null );
				}
			}
		}

		public void Disconnect()
		{
			_link = null;
			_remote.Clear();
			ResetOutInternal();
		}

		private void ResetOutInternal()
		{
			_out.Reset();
			_out.Number( 0 );
			_outCount = 0;
		}

		/// <summary>Drops every subscriber and every queued message (the link stays).</summary>
		public void Clear()
		{
			Array.Clear( _listeners );
			Array.Clear( _queueValues );
			_head = 0;
			_count = 0;
		}

		/// <summary>Joins two streams of this runtime directly; <paramref name="spy"/> sees every batch.</summary>
		public static void Link( DataStream a, DataStream b, Action<SlotWriter>? spy = null )
		{
			BatchReceiver toA = null!;
			BatchReceiver toB = null!;
			a.Connect( new CSDataStreamDelegateLink( batch =>
			{
				spy?.Invoke( batch );
				toB( new SlotReader( batch.Areas ) );
			}, receive => toA = receive ) );
			b.Connect( new CSDataStreamDelegateLink( batch =>
			{
				spy?.Invoke( batch );
				toA( new SlotReader( batch.Areas ) );
			}, receive => toB = receive ) );
		}

		private CSDataStreamListeners? ListenersOfInternal( int id ) => id < _listeners.Length ? _listeners[ id ] : null;

		private void DeliverInternal<T>( CSDataStreamListeners listeners, T value )
		{
			List<CSDataStreamListener?> items = listeners.Items;
			int length = items.Count;
			_delivering++;
			try
			{
				for ( int i = 0; i < length; i++ )
				{
					CSDataStreamListener? listener = items[ i ];
					if ( listener is null )
					{
						continue;
					}
					try
					{
						if ( listener is CSDataStreamListener<T> typed )
						{
							typed.Handler( value );
						}
						else
						{
							listener.InvokeBoxed( value );
						}
					}
					catch ( Exception error )
					{
						_onError( error );
					}
				}
			}
			finally
			{
				EndDeliveryInternal();
			}
		}

		private void DeliverBoxedInternal( CSDataStreamListeners listeners, object? value )
		{
			List<CSDataStreamListener?> items = listeners.Items;
			int length = items.Count;
			_delivering++;
			try
			{
				for ( int i = 0; i < length; i++ )
				{
					try
					{
						items[ i ]?.InvokeBoxed( value );
					}
					catch ( Exception error )
					{
						_onError( error );
					}
				}
			}
			finally
			{
				EndDeliveryInternal();
			}
		}

		private void EndDeliveryInternal()
		{
			_delivering--;
			if ( _delivering == 0 && _dirty.Count > 0 )
			{
				foreach ( CSDataStreamListeners dirty in _dirty )
				{
					dirty.Items.RemoveAll( item => item is null );
					dirty.Dirty = false;
				}
				_dirty.Clear();
			}
		}

		private void EnqueueInternal( int kind, string name, object? value )
		{
			_out.Number( kind );
			_out.String( name );
			if ( kind == Message )
			{
				MessageMapper.WriteValue( _out, value );
			}
			_outCount++;
		}

		private void ReceiveInternal( SlotReader reader )
		{
			try
			{
				int count = reader.Int();
				for ( int i = 0; i < count; i++ )
				{
					int kind = reader.Int();
					int id = DataTag.IdOf( reader.String() );
					switch ( kind )
					{
					case Announce:
						_remote.Add( id );
						break;
					case Withdraw:
						_remote.Remove( id );
						break;
					case Message:
						// from the other side: delivered here, never sent back
						object? value = MessageMapper.ReadValue( ref reader );
						CSDataStreamListeners? listeners = ListenersOfInternal( id );
						if ( listeners is not null && listeners.Live > 0 )
						{
							DeliverBoxedInternal( listeners, value );
						}
						break;
					default:
						throw new FormatException( $"unknown entry kind {kind}" );
					}
				}
			}
			catch ( Exception error ) when ( error is not FormatException { Source: "DataStream" } )
			{
				throw new FormatException( $"DataStream: malformed batch from the other side ({error.Message})", error ) { Source = "DataStream" };
			}
		}

		private void GrowQueueInternal()
		{
			int capacity = _queueTags.Length * 2;
			int[] tags = new int[ capacity ];
			object?[] values = new object?[ capacity ];
			for ( int i = 0; i < _count; i++ )
			{
				int index = ( _head + i ) % _queueTags.Length;
				tags[ i ] = _queueTags[ index ];
				values[ i ] = _queueValues[ index ];
			}
			_queueTags = tags;
			_queueValues = values;
			_head = 0;
		}
	}

	/// <summary>The data stream shared by the managed and TypeScript runtimes.</summary>
	public sealed class CSDataStream : DataStream
	{
		public CSDataStream( Action<Exception>? onError = null, int queueCapacity = 64 )
			: base( onError, queueCapacity )
		{
		}
	}

	/// <summary>A data stream connection backed by send and receive callbacks.</summary>
	public sealed class CSDataStreamDelegateLink : DelegateLink
	{
		public CSDataStreamDelegateLink( Action<SlotWriter> send, Action<BatchReceiver> onReceive )
			: base( send, onReceive )
		{
		}
	}
}