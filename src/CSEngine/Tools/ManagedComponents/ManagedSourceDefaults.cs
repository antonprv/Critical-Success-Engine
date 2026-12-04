// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace CSEngine.Tools
{
	internal static class CSManagedSourceDefaults
	{
		internal static FManagedComponentMember[] Read( string root, FManagedComponentDeclaration entry )
		{
			if ( !entry.Members.Any( member => member.EnumNames is not null || member.Collection is not null || member.Slider is not null
				|| ( member.Exposed && VectorAxesInternal( member.Type ) is not null ) ) ) return entry.Members;
			var declarations = new List<ClassDeclarationSyntax>();
			foreach ( var location in entry.SourceLocations )
			{
				string? text = CSManagedComponentSourceReader.ReadVerifiedText( root, location );
				if ( text is null ) continue;
				var syntax = CSharpSyntaxTree.ParseText( text ).GetRoot();
				if ( syntax.ContainsDiagnostics || syntax.DescendantTrivia().Any( trivia => trivia.IsDirective ) ) continue;
				declarations.AddRange( syntax.DescendantNodes().OfType<ClassDeclarationSyntax>().Where( declaration =>
					!declaration.Modifiers.Any( SyntaxKind.PartialKeyword )
					&& !declaration.Ancestors().OfType<TypeDeclarationSyntax>().Any()
					&& FullNameInternal( declaration ) == entry.FullName ) );
			}
			if ( declarations.Count != 1 ) return entry.Members;
			var type = declarations[ 0 ];
			var fields = type.Members.OfType<FieldDeclarationSyntax>().SelectMany( field => field.Declaration.Variables )
				.ToLookup( variable => variable.Identifier.ValueText, StringComparer.Ordinal );
			return entry.Members.Select( member =>
			{
				var matches = fields[ member.Name ].ToArray();
				if ( member.Kind != "field" || member.DeclaringType != entry.FullName
					|| matches.Length != 1 || matches[ 0 ].Initializer?.Value is not ExpressionSyntax initializer ) return member;
				if ( member.Collection is { } collection )
				{
					return member with { CollectionDefault = CSManagedCollectionDefaults.Read( collection, initializer ) };
				}
				if ( member.Slider is { } slider )
				{
					return member with { Slider = slider with { Default = ReadSliderDefaultInternal( initializer, member.Type ) } };
				}
				if ( member.Exposed && VectorAxesInternal( member.Type ) is { } axes )
				{
					return member with { VectorDefault = ReadVectorInternal( initializer, axes ) };
				}
				if ( member.EnumNames is null || initializer is not MemberAccessExpressionSyntax
					{
						Expression: IdentifierNameSyntax enumType, Name: IdentifierNameSyntax value
					} ) return member;
				string typeName = enumType.Identifier.ValueText;
				string valueName = value.Identifier.ValueText;
				return member.Type == entry.FullName + "+" + typeName
					&& type.Members.OfType<EnumDeclarationSyntax>().Any( item => item.Identifier.ValueText == typeName )
					&& member.EnumNames.Contains( valueName, StringComparer.Ordinal )
					? member with { EnumDefault = valueName }
					: member;
			} ).ToArray();
		}

		private static double? ReadSliderDefaultInternal( ExpressionSyntax expression, string type )
		{
			bool negative = expression is PrefixUnaryExpressionSyntax prefix && prefix.IsKind( SyntaxKind.UnaryMinusExpression );
			if ( negative ) expression = ( (PrefixUnaryExpressionSyntax)expression ).Operand;
			if ( expression is not LiteralExpressionSyntax literal ) return null;

			double value = (type, literal.Token.Value) switch
			{
				( "System.Int32", int integer ) => integer,
				( "System.Single", int integer ) => (float)integer,
				( "System.Single", float single ) => single,
				( "System.Double", int integer ) => integer,
				( "System.Double", float single ) => single,
				( "System.Double", double number ) => number,
				_ => double.NaN,
			};
			return double.IsFinite( value ) ? negative ? -value : value : null;
		}

		private static string[]? VectorAxesInternal( string type ) => type switch
		{
			"System.Numerics.Vector2" => [ "X", "Y" ],
			"System.Numerics.Vector3" => [ "X", "Y", "Z" ],
			_ => null,
		};

		private static Dictionary<string, float>? ReadVectorInternal( ExpressionSyntax initializer, string[] axes )
		{
			// The verified field type determines which target-typed constructor this calls.
			if ( initializer is not ImplicitObjectCreationExpressionSyntax { Initializer: null } creation
				|| creation.ArgumentList.Arguments.Count != axes.Length ) return null;

			var values = new Dictionary<string, float>( StringComparer.Ordinal );
			for ( int i = 0; i < axes.Length; i++ )
			{
				var argument = creation.ArgumentList.Arguments[ i ];
				if ( argument.NameColon is not null || argument.RefKindKeyword.RawKind != 0 ) return null;
				var expression = argument.Expression;
				bool negative = expression is PrefixUnaryExpressionSyntax prefix && prefix.IsKind( SyntaxKind.UnaryMinusExpression );
				if ( negative ) expression = ( (PrefixUnaryExpressionSyntax)expression ).Operand;
				if ( expression is not LiteralExpressionSyntax literal ) return null;
				float value = literal.Token.Value switch
				{
					float single => single,
					int integer => integer,
					_ => float.NaN,
				};
				if ( !float.IsFinite( value ) ) return null;
				values.Add( axes[ i ], negative ? -value : value );
			}
			return values;
		}

		private static string FullNameInternal( ClassDeclarationSyntax type ) =>
			string.Join( ".", type.Ancestors().OfType<BaseNamespaceDeclarationSyntax>()
				.Reverse().Select( item => item.Name.ToString() ).Append( type.Identifier.ValueText ) );
	}
}
