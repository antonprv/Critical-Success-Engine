// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace CSEngine.Tools
{
	public sealed record FManagedComponentSourceLocation( string File, int Line, int Column )
	{
		internal Guid ChecksumAlgorithm { get; init; }
		internal byte[] Checksum { get; init; } = [];
	}

	public sealed record FManagedCollectionShape( string Kind, string ElementType );
	public sealed record FManagedObjectMember( string Name, string Type )
	{
		[JsonIgnore( Condition = JsonIgnoreCondition.WhenWritingNull )]
		public FManagedObjectMember[]? ObjectMembers { get; init; }
		[JsonIgnore( Condition = JsonIgnoreCondition.WhenWritingNull )]
		public string[]? EnumNames { get; init; }
		[JsonIgnore( Condition = JsonIgnoreCondition.WhenWritingNull )]
		public FManagedCollectionShape? Collection { get; init; }
	}
	public sealed record FManagedSliderBounds( double Minimum, double Maximum )
	{
		[JsonIgnore( Condition = JsonIgnoreCondition.WhenWritingNull )]
		public double? Default { get; init; }
	}

	public sealed record FManagedComponentMember( string Name, string DeclaringType, string Type, string Kind, bool Writable )
	{
		public bool Exposed { get; init; }
		public string? DisplayName { get; init; }
		[JsonIgnore( Condition = JsonIgnoreCondition.WhenWritingNull )]
		public string[]? EnumNames { get; init; }
		[JsonIgnore( Condition = JsonIgnoreCondition.WhenWritingNull )]
		public string? EnumDefault { get; init; }
		[JsonIgnore( Condition = JsonIgnoreCondition.WhenWritingNull )]
		public FManagedCollectionShape? Collection { get; init; }
		[JsonIgnore( Condition = JsonIgnoreCondition.WhenWritingNull )]
		public FManagedObjectMember[]? ObjectMembers { get; init; }
		[JsonIgnore( Condition = JsonIgnoreCondition.WhenWritingNull )]
		public JsonElement? CollectionDefault { get; init; }
		[JsonIgnore( Condition = JsonIgnoreCondition.WhenWritingNull )]
		public Dictionary<string, float>? VectorDefault { get; init; }
		[JsonIgnore( Condition = JsonIgnoreCondition.WhenWritingNull )]
		public FManagedSliderBounds? Slider { get; init; }
		[JsonIgnore( Condition = JsonIgnoreCondition.WhenWritingNull )]
		public string? DisplayHint { get; init; }
	}

	public sealed record FManagedComponentDeclaration( string Name, string FullName, string? DisplayName, string[] ScriptAliases )
	{
		public FManagedComponentMember[] Members { get; init; } = [];
		public FManagedComponentSourceLocation[] SourceLocations { get; init; } = [];
	}

	public sealed record FManagedComponentCatalog( string AssemblyName, Guid ModuleVersionId, FManagedComponentDeclaration[] Components )
	{
		public string? AssemblyFile { get; init; }
		public string? AssemblySha256 { get; init; }
	}

	/// <summary>Reads the selected compiled game assembly, without executing user code or loading it into the runtime.</summary>
	public static class CSManagedComponentDiscovery
	{
		public static FManagedComponentCatalog Read( string assemblyFile )
		{
			string path = Path.GetFullPath( assemblyFile );
			string directory = Path.GetDirectoryName( path )!;
			string enginePath = Path.Combine( directory, "CSEngine.Scripting.dll" );
			var paths = Directory.EnumerateFiles( directory, "*.dll" )
				.Concat( Directory.EnumerateFiles( Path.GetDirectoryName( typeof( object ).Assembly.Location )!, "*.dll" ) )
				.DistinctBy( file => Path.GetFileName( file ), StringComparer.OrdinalIgnoreCase );
			using MetadataLoadContext context = new( new PathAssemblyResolver( paths ), "System.Private.CoreLib" );
			Assembly assembly = context.LoadFromAssemblyPath( path );
			Assembly engine = context.LoadFromAssemblyPath( enginePath );
			if ( engine.GetName().Name != "CSEngine.Scripting" )
			{
				throw new InvalidOperationException( "The managed scripting dependency has an unexpected assembly identity." );
			}
			Type component = engine.GetType( "CSEngine.Component", throwOnError: true )!;
			// Older compiled SDK artifacts may not define the optional presentation attributes.
			Type? aliasAttribute = engine.GetType( "CSEngine.ScriptAliasAttribute" );
			Type? displayAttribute = engine.GetType( "CSEngine.ShowAsAttribute" );
			var components = assembly.GetTypes().Where( type => type.IsVisible && !type.IsAbstract
				&& !type.ContainsGenericParameters && component.IsAssignableFrom( type )
				&& type.GetConstructor( Type.EmptyTypes ) is not null ).ToArray();

			// Match CSScriptRegistry: fully qualified names win, and the first simple name remains a legacy key.
			Dictionary<string, Type> names = new( StringComparer.Ordinal );
			foreach ( Type type in components )
			{
				names[ type.FullName! ] = type;
				names.TryAdd( type.Name, type );
			}
			Dictionary<string, Type> aliases = new( StringComparer.Ordinal );
			List<FManagedComponentDeclaration> entries = new();
			var sources = CSManagedComponentSourceReader.Read( path, assembly.ManifestModule.ModuleVersionId, components.Select( type => type.MetadataToken ) );
			foreach ( Type type in components )
			{
				List<string> keys = new();
				if ( type.Name != type.FullName && names[ type.Name ] == type )
				{
					keys.Add( type.Name );
				}
				string? displayName = null;
				foreach ( CustomAttributeData attribute in type.GetCustomAttributesData() )
				{
					if ( attribute.AttributeType == displayAttribute )
					{
						displayName = attribute.ConstructorArguments[ 0 ].Value as string;
					}
					else if ( attribute.AttributeType == aliasAttribute )
					{
						string? alias = attribute.ConstructorArguments[ 0 ].Value as string;
						if ( string.IsNullOrWhiteSpace( alias ) || alias != alias.Trim() || alias.Contains( ',' ) )
						{
							throw new InvalidOperationException( $"Invalid script alias on {type.FullName}." );
						}
						if ( ( names.TryGetValue( alias, out Type? existing ) || aliases.TryGetValue( alias, out existing ) ) && existing != type )
						{
							throw new InvalidOperationException( $"Script alias '{alias}' conflicts with {existing.FullName}." );
						}
						aliases.TryAdd( alias, type );
						if ( alias != type.FullName )
						{
							keys.Add( alias );
						}
					}
				}
				entries.Add( new( type.Name, type.FullName!, displayName, keys.Distinct( StringComparer.Ordinal ).ToArray() )
				{
					Members = ReadMembersInternal( type, component ),
					SourceLocations = sources.GetValueOrDefault( type.MetadataToken ) ?? [],
				} );
			}
			return new( assembly.GetName().Name!, assembly.ManifestModule.ModuleVersionId,
				entries.OrderBy( entry => entry.FullName, StringComparer.Ordinal ).ToArray() );
		}
		// Mirror MessageMapper's public instance-member write eligibility, without reading any instance values.
		// Engine-owned Component state is not a user declaration; Inspector exposure is a separate policy.
		private static FManagedComponentMember[] ReadMembersInternal( Type type, Type component )
		{
			const BindingFlags flags = BindingFlags.Public | BindingFlags.Instance;
			Type? sliderAttribute = component.Assembly.GetType( "CSEngine.InspectorSliderAttribute" );
			Type? displayHintAttribute = component.Assembly.GetType( "CSEngine.InspectorDisplayAttribute" );
			List<FManagedComponentMember> members = new();
			foreach ( FieldInfo field in type.GetFields( flags ) )
			{
				if ( field.DeclaringType == component )
				{
					continue;
				}
				var exposure = ReadExposureInternal( field );
				members.Add( new( field.Name, field.DeclaringType!.FullName!, field.FieldType.ToString(), "field", !field.IsInitOnly )
				{
					Exposed = exposure.Exposed,
					DisplayName = exposure.DisplayName,
					EnumNames = exposure.Exposed ? ReadEnumNamesInternal( field.FieldType ) : null,
					ObjectMembers = exposure.Exposed ? ReadObjectMembersInternal( field.FieldType, [], 0 ) : null,
					Collection = exposure.Exposed ? ReadCollectionInternal( field.FieldType ) : null,
					Slider = exposure.Exposed ? ReadSliderInternal( field, field.FieldType, sliderAttribute ) : null,
					DisplayHint = exposure.Exposed ? ReadDisplayHintInternal( field, displayHintAttribute ) : null,
				} );
			}
			foreach ( PropertyInfo property in type.GetProperties( flags ) )
			{
				if ( property.DeclaringType == component || property.GetMethod is null || property.GetIndexParameters().Length != 0 )
				{
					continue;
				}
				var exposure = ReadExposureInternal( property );
				members.Add( new( property.Name, property.DeclaringType!.FullName!, property.PropertyType.ToString(), "property",
					property.SetMethod is { IsPublic: true } )
				{
					Exposed = exposure.Exposed,
					DisplayName = exposure.DisplayName,
					EnumNames = exposure.Exposed ? ReadEnumNamesInternal( property.PropertyType ) : null,
					ObjectMembers = exposure.Exposed ? ReadObjectMembersInternal( property.PropertyType, [], 0 ) : null,
					Collection = exposure.Exposed ? ReadCollectionInternal( property.PropertyType ) : null,
					Slider = exposure.Exposed ? ReadSliderInternal( property, property.PropertyType, sliderAttribute ) : null,
					DisplayHint = exposure.Exposed ? ReadDisplayHintInternal( property, displayHintAttribute ) : null,
				} );
			}
			return members.OrderBy( member => member.Name, StringComparer.Ordinal )
				.ThenBy( member => member.DeclaringType, StringComparer.Ordinal )
				.ThenBy( member => member.Kind, StringComparer.Ordinal )
				.ThenBy( member => member.Type, StringComparer.Ordinal ).ToArray();
		}

		private static string? ReadDisplayHintInternal( MemberInfo member, Type? hintAttribute )
		{
			if ( hintAttribute is null )
			{
				return null;
			}
			var hints = member.GetCustomAttributesData().Where( entry => entry.AttributeType == hintAttribute ).ToArray();
			return hints.Length == 1 && hints[ 0 ].ConstructorArguments is [{ Value: string kind }]
				&& kind is "Vector2" or "Vector3" ? kind : null;
		}

		private static FManagedSliderBounds? ReadSliderInternal( MemberInfo member, Type type, Type? sliderAttribute )
		{
			if ( sliderAttribute is null || type.FullName is not ( "System.Int32" or "System.Single" or "System.Double" ) )
			{
				return null;
			}
			var attributes = member.GetCustomAttributesData().Where( entry => entry.AttributeType == sliderAttribute ).ToArray();
			if ( attributes.Length != 1 || attributes[ 0 ].ConstructorArguments is not
				[{ Value: double minimum }, { Value: double maximum }]
				|| !double.IsFinite( minimum ) || !double.IsFinite( maximum )
				|| minimum >= maximum || !double.IsFinite( maximum - minimum ) )
			{
				return null;
			}
			if ( type.FullName == "System.Int32" && ( minimum < int.MinValue || maximum > int.MaxValue
				|| Math.Truncate( minimum ) != minimum || Math.Truncate( maximum ) != maximum ) )
			{
				return null;
			}
			if ( type.FullName == "System.Single" && ( minimum < -float.MaxValue || maximum > float.MaxValue
				|| (float)minimum >= (float)maximum ) )
			{
				return null;
			}
			return new( minimum, maximum );
		}

		private static FManagedObjectMember[]? ReadObjectMembersInternal( Type type, HashSet<Type> path, int depth )
		{
			if ( depth >= 4 || !type.IsClass || type.IsAbstract || type.IsGenericType
				|| type.Namespace == "System" || type.GetConstructor( Type.EmptyTypes ) is null
				|| !path.Add( type ) )
			{
				return null;
			}

			const BindingFlags flags = BindingFlags.Public | BindingFlags.Instance;
			var fields = type.GetFields( flags ).Where( field => !field.IsInitOnly )
				.Select( field => (field.Name, Type: field.FieldType) );
			var properties = type.GetProperties( flags )
				.Where( property => property.GetIndexParameters().Length == 0 && property.SetMethod?.IsPublic == true )
				.Select( property => (property.Name, Type: property.PropertyType) );
			var members = new List<FManagedObjectMember>();
			foreach ( var member in fields.Concat( properties ).GroupBy( member => member.Name, StringComparer.Ordinal )
				.OrderBy( group => group.Key, StringComparer.Ordinal ) )
			{
				if ( members.Count == 64 )
				{
					break;
				}
				if ( member.Count() != 1 )
				{
					continue;
				}
				Type memberType = member.First().Type;
				var children = ReadObjectMembersInternal( memberType, path, depth + 1 );
				var enumNames = ReadEnumNamesInternal( memberType );
				var collection = ReadCollectionInternal( memberType );
				if ( children is not null || enumNames is not null || collection is not null
					|| memberType.FullName is "System.Boolean" or "System.String"
					or "System.Int32" or "System.Single" or "System.Double" )
				{
					members.Add( new( member.Key, memberType.ToString() ) {
						ObjectMembers = children,
						EnumNames = enumNames,
						Collection = collection,
					} );
				}
			}
			path.Remove( type );
			return members.Count == 0 ? null : members.ToArray();
		}

		private static FManagedCollectionShape? ReadCollectionInternal( Type memberType )
		{
			string kind = "list";
			Type? element = memberType.IsSZArray ? memberType.GetElementType() : null;
			if ( memberType.IsConstructedGenericType )
			{
				string? definition = memberType.GetGenericTypeDefinition().FullName;
				Type[] arguments = memberType.GetGenericArguments();
				if ( definition == "System.Collections.Generic.List`1" )
				{
					element = arguments[ 0 ];
				}
				else if ( definition == "System.Collections.Generic.Dictionary`2" && arguments[ 0 ].FullName == "System.String" )
				{
					kind = "dictionary";
					element = arguments[ 1 ];
				}
			}

			return element?.FullName is "System.Boolean" or "System.String" or "System.Int32" or "System.Double"
				? new( kind, element.FullName ) : null;
		}

		private static string[]? ReadEnumNamesInternal( Type memberType )
		{
			// MetadataLoadContext types do not share runtime type identity.
			Type type = memberType.IsConstructedGenericType
				&& memberType.GetGenericTypeDefinition().FullName == "System.Nullable`1"
				? memberType.GetGenericArguments()[ 0 ]
				: memberType;
			if ( !type.IsEnum )
			{
				return null;
			}
			return type.GetFields( BindingFlags.Public | BindingFlags.Static )
				.Where( field => field.IsLiteral )
				.Select( field => field.Name )
				.OrderBy( name => name, StringComparer.Ordinal )
				.ToArray();
		}

		// Inspector exposure is explicit; Writable only describes assignment eligibility.
		private static (bool Exposed, string? DisplayName) ReadExposureInternal( MemberInfo member )
		{
			bool exposed = false;
			string? displayName = null;
			foreach ( CustomAttributeData attribute in member.GetCustomAttributesData() )
			{
				if ( attribute.AttributeType.Name == "ExposeAttribute" )
				{
					exposed = true;
				}
				else if ( attribute.AttributeType.Name == "ExposeAsAttribute" )
				{
					if ( attribute.ConstructorArguments.Count != 1
						|| attribute.ConstructorArguments[ 0 ].Value is not string name
						|| string.IsNullOrWhiteSpace( name ) || name != name.Trim()
						|| name.Any( char.IsControl ) || displayName is not null )
					{
						throw new InvalidOperationException( $"Invalid Inspector exposure on {member.DeclaringType?.FullName}.{member.Name}." );
					}
					exposed = true;
					displayName = name;
				}
			}
			return (exposed, displayName);
		}
	}
}
