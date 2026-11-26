// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Reflection.Metadata;
using System.Reflection.Metadata.Ecma335;
using System.Reflection.PortableExecutable;
using System.Text.Json;

if ( args.Length != 3 )
{
	Console.Error.WriteLine( "Usage: ManagedSymbols <assembly directory> <map directory> <source root>" );
	return 2;
}

var assemblies = Path.GetFullPath( args[ 0 ] );
var output = Path.GetFullPath( args[ 1 ] );
var root = Path.GetFullPath( args[ 2 ] );
Directory.CreateDirectory( output );
foreach ( var assembly in Directory.EnumerateFiles( assemblies, "*.dll" ) )
{
	var pdb = Path.ChangeExtension( assembly, ".pdb" );
	if ( !File.Exists( pdb ) )
	{
		continue;
	}

	using var peStream = File.OpenRead( assembly );
	using var pe = new PEReader( peStream );
	using var pdbStream = File.OpenRead( pdb );
	using var provider = MetadataReaderProvider.FromPortablePdbStream( pdbStream );
	var metadata = pe.GetMetadataReader();
	var debug = provider.GetMetadataReader();
	var sources = new List<string>();
	var contents = new List<string?>();
	var symbols = new List<FManagedSymbol>();
	foreach ( var typeHandle in metadata.TypeDefinitions )
	{
		var type = metadata.GetTypeDefinition( typeHandle );
		var typeName = TypeName( metadata, typeHandle );
		foreach ( var handle in type.GetMethods() )
		{
			var method = metadata.GetMethodDefinition( handle );
			var info = debug.GetMethodDebugInformation( MetadataTokens.MethodDebugInformationHandle( MetadataTokens.GetRowNumber( handle ) ) );
			var point = info.GetSequencePoints().FirstOrDefault( point => !point.IsHidden && !point.Document.IsNil );
			if ( point.Document.IsNil )
			{
				continue;
			}

			var file = debug.GetString( debug.GetDocument( point.Document ).Name );
			var source = Path.GetRelativePath( root, file ).Replace( '\\', '/' );
			var index = sources.IndexOf( source );
			if ( index < 0 )
			{
				index = sources.Count;
				sources.Add( source );
				contents.Add( File.Exists( file ) ? File.ReadAllText( file ) : null );
			}
			var parameters = method.GetParameters().Count( parameter => metadata.GetParameter( parameter ).SequenceNumber > 0 );
			symbols.Add( new FManagedSymbol( $"{typeName}:{metadata.GetString( method.Name )}", parameters, index, point.StartLine, point.StartColumn ) );
		}
	}
	var map = new
	{
		version = 3,
		file = Path.GetFileName( assembly ),
		sources,
		sourcesContent = contents,
		names = symbols.Select( symbol => symbol.Name ).Distinct().ToArray(),
		mappings = "",
		x_cseManaged = symbols,
	};
	File.WriteAllText( Path.Combine( output, Path.GetFileName( assembly ) + ".map" ), JsonSerializer.Serialize( map ) + "\n" );
}
return 0;

static string TypeName( MetadataReader reader, TypeDefinitionHandle handle )
{
	var type = reader.GetTypeDefinition( handle );
	var parent = type.GetDeclaringType();
	var name = reader.GetString( type.Name );
	if ( !parent.IsNil )
	{
		return TypeName( reader, parent ) + "+" + name;
	}
	var ns = reader.GetString( type.Namespace );
	return ns.Length == 0 ? name : ns + "." + name;
}

internal sealed record FManagedSymbol( string Name, int Parameters, int Source, int Line, int Column );