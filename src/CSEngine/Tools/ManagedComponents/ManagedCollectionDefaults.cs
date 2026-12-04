// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Text.Json;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace CSEngine.Tools
{
	internal static class CSManagedCollectionDefaults
	{
		// Match the Inspector snapshot budget.
		private const int MaxEntries = 255;
		private const int MaxText = 16384;

		internal static JsonElement? Read( FManagedCollectionShape shape, ExpressionSyntax initializer )
		{
			if ( shape.Kind == "dictionary" )
			{
				return ReadDictionaryInternal( shape.ElementType, initializer );
			}

			IEnumerable<ExpressionSyntax?>? items = initializer switch
			{
				CollectionExpressionSyntax collection => collection.Elements.Select( item => ( item as ExpressionElementSyntax )?.Expression ),
				ImplicitObjectCreationExpressionSyntax { ArgumentList.Arguments.Count: 0 } creation =>
					creation.Initializer?.Expressions ?? default( SeparatedSyntaxList<ExpressionSyntax> ),
				ImplicitArrayCreationExpressionSyntax array => array.Initializer.Expressions,
				InitializerExpressionSyntax array when array.IsKind( SyntaxKind.ArrayInitializerExpression ) => array.Expressions,
				_ => null,
			};
			if ( items is null ) return null;

			var values = new List<object>();
			int text = MaxText;
			foreach ( var item in items )
			{
				if ( values.Count == MaxEntries || ReadScalarInternal( shape.ElementType, item, ref text ) is not object value )
				{
					return null;
				}
				values.Add( value );
			}
			return JsonSerializer.SerializeToElement( values );
		}

		private static JsonElement? ReadDictionaryInternal( string elementType, ExpressionSyntax initializer )
		{
			if ( initializer is not ImplicitObjectCreationExpressionSyntax { ArgumentList.Arguments.Count: 0 } creation )
			{
				return null;
			}
			var items = creation.Initializer?.Expressions ?? default;
			if ( items.Count > MaxEntries ) return null;
			var values = new Dictionary<string, object>( StringComparer.Ordinal );
			int text = MaxText;
			foreach ( var item in items )
			{
				(ExpressionSyntax? key, ExpressionSyntax? value) = item switch
				{
					AssignmentExpressionSyntax { Left: ImplicitElementAccessSyntax { ArgumentList.Arguments.Count: 1 } access }
						when item.IsKind( SyntaxKind.SimpleAssignmentExpression ) =>
						(access.ArgumentList.Arguments[ 0 ].Expression, ( (AssignmentExpressionSyntax)item ).Right),
					InitializerExpressionSyntax { Expressions.Count: 2 } pair when pair.IsKind( SyntaxKind.ComplexElementInitializerExpression ) =>
						(pair.Expressions[ 0 ], pair.Expressions[ 1 ]),
					_ => (null, null),
				};
				if ( ReadScalarInternal( "System.String", key, ref text ) is not string name
					|| ReadScalarInternal( elementType, value, ref text ) is not object scalar
					|| !values.TryAdd( name, scalar ) )
				{
					return null;
				}
			}
			return JsonSerializer.SerializeToElement( values );
		}

		private static object? ReadScalarInternal( string type, ExpressionSyntax? expression, ref int text )
		{
			bool negative = expression is PrefixUnaryExpressionSyntax prefix && prefix.IsKind( SyntaxKind.UnaryMinusExpression );
			if ( negative ) expression = ( (PrefixUnaryExpressionSyntax)expression! ).Operand;
			if ( expression is not LiteralExpressionSyntax literal ) return null;

			return (type, literal.Token.Value) switch
			{
				("System.String", string value ) when !negative && value.Length <= 4096 && ( text -= value.Length ) >= 0 => value,
				("System.Boolean", bool value ) when !negative => value,
				("System.Int32", int value ) => negative ? -value : value,
				("System.Int32", uint value ) when negative && value == 2147483648U => int.MinValue,
				("System.Double", int value ) => negative ? -(double)value : value,
				("System.Double", double value ) when double.IsFinite( value ) => negative ? -value : value,
				_ => null,
			};
		}
	}
}
