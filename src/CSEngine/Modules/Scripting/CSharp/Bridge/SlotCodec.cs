// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// How a contract call's values lie in memory both runtimes share: three typed areas, each with its own cursor - numbers
// (double: int, float, double, bool, counts and lengths), the UTF-16 units of strings (char) and raw bytes. The fields go
// in the order the contract declares them, no type tags, no names: the generated code on each side knows the layout
// (Modules/Scripting/Source/SlotCodec.ts reads and writes the same areas as Float64Array, Uint16Array, Uint8Array).
// Nothing is encoded or parsed - values are written and read by index. A string is its length (a number) and its units;
// bytes their length and the bytes; vec3, quat 3 and 4 numbers; an array its count and its items; a nullable value a
// number (1 there, 0 null) before it.

using System;
using System.Numerics;

namespace CSEngine.Bridge
{
	/// <summary>The three areas a call's values go into. Pinned when TypeScript sees them (<see cref="SharedSlots"/>).</summary>
	public sealed class SlotAreas
	{
		private readonly bool _pinned;

		public SlotAreas( int numbers = 64, int chars = 256, int bytes = 256, bool pinned = false )
		{
			_pinned = pinned;
			Numbers = New<double>( numbers );
			Chars = New<char>( chars );
			Bytes = New<byte>( bytes );
		}

		public double[] Numbers { get; private set; }

		public char[] Chars { get; private set; }

		public byte[] Bytes { get; private set; }

		/// <summary>Bumped whenever an area is replaced by a larger one (TypeScript views them anew).</summary>
		public int Version { get; private set; }

		public void GrowNumbers( int count ) => Numbers = Grow( Numbers, count );

		public void GrowChars( int count ) => Chars = Grow( Chars, count );

		public void GrowBytes( int count ) => Bytes = Grow( Bytes, count );

		private T[] Grow<T>( T[] old, int count )
		{
			if ( count <= old.Length )
			{
				return old;
			}
			T[] grown = New<T>( Math.Max( count, old.Length * 2 ) );
			old.CopyTo( grown, 0 );
			Version++;
			return grown;
		}

		private T[] New<T>( int length ) => _pinned ? GC.AllocateArray<T>( length, pinned: true ) : new T[ length ];
	}

	/// <summary>Writes values one after another into the areas.</summary>
	public sealed class SlotWriter
	{
		public SlotWriter( SlotAreas areas )
		{
			Areas = areas;
		}

		public SlotAreas Areas { get; private set; }

		public int NumberCount { get; private set; }

		public int CharCount { get; private set; }

		public int ByteCount { get; private set; }

		public SlotWriter Reset( SlotAreas? areas = null )
		{
			Areas = areas ?? Areas;
			NumberCount = CharCount = ByteCount = 0;
			return this;
		}

		public void Number( double value )
		{
			if ( NumberCount >= Areas.Numbers.Length )
			{
				Areas.GrowNumbers( NumberCount + 1 );
			}
			Areas.Numbers[ NumberCount++ ] = value;
		}

		public void Bool( bool value ) => Number( value ? 1 : 0 );

		public void String( string value )
		{
			Number( value.Length );
			Areas.GrowChars( CharCount + value.Length );
			value.CopyTo( Areas.Chars.AsSpan( CharCount ) );
			CharCount += value.Length;
		}

		public void Blob( byte[] value )
		{
			Number( value.Length );
			Areas.GrowBytes( ByteCount + value.Length );
			value.CopyTo( Areas.Bytes, ByteCount );
			ByteCount += value.Length;
		}

		public void Vector3( Vector3 value )
		{
			Number( value.X );
			Number( value.Y );
			Number( value.Z );
		}

		public void Quaternion( Quaternion value )
		{
			Number( value.X );
			Number( value.Y );
			Number( value.Z );
			Number( value.W );
		}

		/// <summary>Whether a nullable value follows (true) or it is null.</summary>
		public bool Present( object? value )
		{
			Number( value is null ? 0 : 1 );
			return value is not null;
		}
	}

	/// <summary>Reads values in the order they were written.</summary>
	public ref struct SlotReader
	{
		private readonly SlotAreas _areas;
		private int _number;
		private int _char;
		private int _byte;

		public SlotReader( SlotAreas areas )
		{
			_areas = areas;
			_number = _char = _byte = 0;
		}

		public double Number() => _areas.Numbers[ _number++ ];

		public int Int() => (int)Number();

		public float Float() => (float)Number();

		public bool Bool() => Number() != 0;

		public string String()
		{
			int length = Int();
			string value = new( _areas.Chars, _char, length );
			_char += length;
			return value;
		}

		public byte[] Blob()
		{
			int length = Int();
			byte[] value = _areas.Bytes.AsSpan( _byte, length ).ToArray();
			_byte += length;
			return value;
		}

		public Vector3 Vector3() => new( Float(), Float(), Float() );

		public Quaternion Quaternion() => new( Float(), Float(), Float(), Float() );
	}
}
