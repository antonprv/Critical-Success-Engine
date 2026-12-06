// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System;
using System.Buffers;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Diagnostics.CodeAnalysis;
using System.Reflection;
using System.Numerics;
using System.Text;
using System.Text.Json;

namespace CSEngine
{
	internal static class InspectorCollectionSnapshot
	{
		// Match the worker snapshot budgets, including the root value.
		private const int MaxNodes = 256;
		private const int MaxDepth = 8;
		private const int MaxStringLength = 4096;
		private const int MaxTextLength = 16384;

		internal static string? Copy( Type type, object value, Assembly gameAssembly )
		{
			if ( value is int integer ) return integer.ToString( CultureInfo.InvariantCulture );
			if ( value is float single && float.IsFinite( single ) ) return single.ToString( "R", CultureInfo.InvariantCulture );
			if ( value is double number && double.IsFinite( number ) ) return number.ToString( "R", CultureInfo.InvariantCulture );
			if ( value is Vector2 vector2 ) return CopyVectorInternal( vector2.X, vector2.Y );
			if ( value is Vector3 vector3 ) return CopyVectorInternal( vector3.X, vector3.Y, vector3.Z );

			var buffer = new ArrayBufferWriter<byte>();
			using var writer = new Utf8JsonWriter( buffer );
			int nodes = MaxNodes;
			int text = MaxTextLength;
			var ancestors = new HashSet<object>( ReferenceEqualityComparer.Instance );
			bool written = value is bool or string
				? WriteValueInternal( writer, value, ref text )
				: WriteContainerInternal( writer, type, value, gameAssembly, ancestors, 0, ref nodes, ref text );
			if ( !written )
			{
				return null;
			}
			writer.Flush();
			return Encoding.UTF8.GetString( buffer.WrittenSpan );
		}

		[UnconditionalSuppressMessage( "Trimming", "IL2070", Justification = "Only fields from the rooted game assembly are reflected." )]
		private static bool WriteContainerInternal( Utf8JsonWriter writer, Type type, object value, Assembly gameAssembly,
			HashSet<object> ancestors, int depth, ref int nodes, ref int text )
		{
			if ( --nodes < 0 || depth > MaxDepth || value.GetType() != type || !ancestors.Add( value ) )
			{
				return false;
			}

			try
			{
				Type? element = type.IsSZArray ? type.GetElementType() : null;
				bool dictionary = false;
				if ( type.IsGenericType )
				{
					Type definition = type.GetGenericTypeDefinition();
					Type[] arguments = type.GetGenericArguments();
					dictionary = definition == typeof( Dictionary<,> ) && arguments[0] == typeof( string );
					if ( dictionary || definition == typeof( List<> ) ) element = arguments[^1];
				}
				if ( element == typeof( string ) || element == typeof( bool ) || element == typeof( int ) || element == typeof( double ) )
				{
					return WriteCollectionInternal( writer, (ICollection)value, dictionary, depth, ref nodes, ref text );
				}
				if ( !type.IsClass || type.IsGenericType || type.IsArray || type.Assembly != gameAssembly
					|| typeof( Component ).IsAssignableFrom( type ) || typeof( Delegate ).IsAssignableFrom( type ) )
				{
					return false;
				}

				FieldInfo[] fields = type.GetFields( BindingFlags.Instance | BindingFlags.Public );
				if ( fields.Length == 0 || fields.Length > nodes ) return false;
				var names = new HashSet<string>( StringComparer.Ordinal );
				writer.WriteStartObject();
				foreach ( FieldInfo field in fields )
				{
					if ( !names.Add( field.Name ) || !ConsumeTextInternal( field.Name, ref text ) ) return false;
					writer.WritePropertyName( field.Name );
					object? child = field.GetValue( value );
					if ( child is not null && child.GetType().IsClass && child is not string )
					{
						if ( !WriteContainerInternal( writer, field.FieldType, child, gameAssembly, ancestors, depth + 1, ref nodes, ref text ) ) return false;
					}
					else if ( --nodes < 0 || depth == MaxDepth || !WriteValueInternal( writer, child, ref text ) )
					{
						return false;
					}
				}
				writer.WriteEndObject();
				return true;
			}
			finally
			{
				ancestors.Remove( value );
			}
		}

		private static bool WriteCollectionInternal( Utf8JsonWriter writer, ICollection value, bool dictionary,
			int depth, ref int nodes, ref int text )
		{
			if ( value.Count > nodes || ( depth == MaxDepth && value.Count > 0 ) ) return false;
			nodes -= value.Count;
			if ( dictionary )
			{
				writer.WriteStartObject();
				foreach ( DictionaryEntry entry in (IDictionary)value )
				{
					if ( entry.Key is not string key || !ConsumeTextInternal( key, ref text ) ) return false;
					writer.WritePropertyName( key );
					if ( !WriteValueInternal( writer, entry.Value, ref text ) ) return false;
				}
				writer.WriteEndObject();
			}
			else
			{
				writer.WriteStartArray();
				foreach ( object? item in (IList)value )
				{
					if ( !WriteValueInternal( writer, item, ref text ) ) return false;
				}
				writer.WriteEndArray();
			}
			return true;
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
				case float single when float.IsFinite( single ): writer.WriteNumberValue( single ); return true;
				case Enum enumeration when Enum.GetName( enumeration.GetType(), enumeration ) is string name
					&& ConsumeTextInternal( name, ref remainingText ): writer.WriteStringValue( name ); return true;
				case double number when double.IsFinite( number ): writer.WriteNumberValue( number ); return true;
				case string text when ConsumeTextInternal( text, ref remainingText ): writer.WriteStringValue( text ); return true;
				default: return false;
			}
		}
	}
}
