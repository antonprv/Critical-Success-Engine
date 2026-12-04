// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System;
using System.Buffers;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Numerics;
using System.Text;
using System.Text.Json;

namespace CSEngine
{
	internal static class InspectorCollectionSnapshot
	{
		// Match the worker snapshot budget: 256 nodes including the collection itself.
		private const int MaxEntries = 255;
		private const int MaxStringLength = 4096;
		private const int MaxTextLength = 16384;

		internal static string? Copy( Type type, object value )
		{
			if ( value is int integer ) return integer.ToString( CultureInfo.InvariantCulture );
			if ( value is float single && float.IsFinite( single ) ) return single.ToString( "R", CultureInfo.InvariantCulture );
			if ( value is double number && double.IsFinite( number ) ) return number.ToString( "R", CultureInfo.InvariantCulture );
			if ( value is Vector2 vector2 ) return CopyVectorInternal( vector2.X, vector2.Y );
			if ( value is Vector3 vector3 ) return CopyVectorInternal( vector3.X, vector3.Y, vector3.Z );

			Type? element = type.IsSZArray ? type.GetElementType() : null;
			bool dictionary = false;
			if ( type.IsGenericType )
			{
				Type definition = type.GetGenericTypeDefinition();
				Type[] arguments = type.GetGenericArguments();
				dictionary = definition == typeof( Dictionary<,> ) && arguments[0] == typeof( string );
				if ( dictionary || definition == typeof( List<> ) ) element = arguments[^1];
			}
			if ( element != typeof( string ) && element != typeof( bool ) && element != typeof( int ) && element != typeof( double ) )
			{
				return null;
			}
			if ( ((ICollection)value).Count > MaxEntries ) return null;

			var buffer = new ArrayBufferWriter<byte>();
			using var writer = new Utf8JsonWriter( buffer );
			int remainingText = MaxTextLength;
			if ( dictionary )
			{
				writer.WriteStartObject();
				foreach ( DictionaryEntry entry in (IDictionary)value )
				{
					if ( entry.Key is not string key || !ConsumeTextInternal( key, ref remainingText ) ) return null;
					writer.WritePropertyName( key );
					if ( !WriteValueInternal( writer, entry.Value, ref remainingText ) ) return null;
				}
				writer.WriteEndObject();
			}
			else
			{
				writer.WriteStartArray();
				foreach ( object? item in (IList)value )
				{
					if ( !WriteValueInternal( writer, item, ref remainingText ) ) return null;
				}
				writer.WriteEndArray();
			}
			writer.Flush();
			return Encoding.UTF8.GetString( buffer.WrittenSpan );
		}

		private static string? CopyVectorInternal( float x, float y, float? z = null )
		{
			if ( !float.IsFinite( x ) || !float.IsFinite( y ) || ( z.HasValue && !float.IsFinite( z.Value ) ) )
			{
				return null;
			}
			var buffer = new ArrayBufferWriter<byte>();
			using var writer = new Utf8JsonWriter( buffer );
			writer.WriteStartObject();
			writer.WriteNumber( "X", x );
			writer.WriteNumber( "Y", y );
			if ( z.HasValue ) writer.WriteNumber( "Z", z.Value );
			writer.WriteEndObject();
			writer.Flush();
			return Encoding.UTF8.GetString( buffer.WrittenSpan );
		}

		private static bool ConsumeTextInternal( string text, ref int remainingText )
		{
			remainingText -= text.Length;
			return text.Length <= MaxStringLength && remainingText >= 0;
		}

		private static bool WriteValueInternal( Utf8JsonWriter writer, object? value, ref int remainingText )
		{
			switch ( value )
			{
				case null: writer.WriteNullValue(); return true;
				case bool boolean: writer.WriteBooleanValue( boolean ); return true;
				case int integer: writer.WriteNumberValue( integer ); return true;
				case double number when double.IsFinite( number ): writer.WriteNumberValue( number ); return true;
				case string text when ConsumeTextInternal( text, ref remainingText ): writer.WriteStringValue( text ); return true;
				default: return false;
			}
		}
	}
}
