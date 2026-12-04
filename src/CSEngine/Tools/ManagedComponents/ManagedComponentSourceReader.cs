// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Reflection.Metadata;
using System.Reflection.Metadata.Ecma335;
using System.Reflection.PortableExecutable;

namespace CSEngine.Tools
{
	/// <summary>Optional navigation hints from a matching sidecar portable PDB, never from executing game code.</summary>
	internal static class CSManagedComponentSourceReader
	{
		public static Dictionary<int, FManagedComponentSourceLocation[]> Read( string assemblyFile, Guid moduleVersionId, IEnumerable<int> typeTokens )
		{
			try
			{
				string pdbFile = Path.ChangeExtension( assemblyFile, ".pdb" );
				if ( !File.Exists( pdbFile ) )
				{
					return new();
				}

				using PEReader pe = new( File.OpenRead( assemblyFile ) );
				MetadataReader metadata = pe.GetMetadataReader();
				if ( metadata.GetGuid( metadata.GetModuleDefinition().Mvid ) != moduleVersionId )
				{
					return new();
				}

				using MetadataReaderProvider provider = MetadataReaderProvider.FromPortablePdbStream( File.OpenRead( pdbFile ) );
				MetadataReader debug = provider.GetMetadataReader();
				if ( debug.DebugMetadataHeader is not { Id.Length: 20 } header )
				{
					return new();
				}
				BlobContentId id = new( header.Id );
				bool matches = pe.ReadDebugDirectory().Any( entry =>
				{
					if ( entry.Type != DebugDirectoryEntryType.CodeView || !entry.IsPortableCodeView || entry.Stamp != id.Stamp )
					{
						return false;
					}
					CodeViewDebugDirectoryData data = pe.ReadCodeViewDebugDirectoryData( entry );
					return data.Guid == id.Guid && data.Age == 1;
				} );
				if ( !matches )
				{
					return new();
				}

				Dictionary<int, FManagedComponentSourceLocation[]> result = new();
				foreach ( int token in typeTokens )
				{
					TypeDefinition type = metadata.GetTypeDefinition( (TypeDefinitionHandle)MetadataTokens.Handle( token ) );
					var locations = new List<FManagedComponentSourceLocation>();
					foreach ( MethodDefinitionHandle method in type.GetMethods() )
					{
						MethodDebugInformation info = debug.GetMethodDebugInformation( MetadataTokens.MethodDebugInformationHandle( MetadataTokens.GetRowNumber( method ) ) );
						foreach ( SequencePoint point in info.GetSequencePoints() )
						{
							DocumentHandle document = point.Document.IsNil ? info.Document : point.Document;
							if ( point.IsHidden || document.IsNil || point.StartLine <= 0 || point.StartColumn <= 0 )
							{
								continue;
							}
							Document source = debug.GetDocument( document );
							string file = debug.GetString( source.Name );
							if ( !string.IsNullOrEmpty( file ) )
							{
								locations.Add( new( file, point.StartLine, point.StartColumn )
								{
									ChecksumAlgorithm = source.HashAlgorithm.IsNil ? Guid.Empty : debug.GetGuid( source.HashAlgorithm ),
									Checksum = source.Hash.IsNil ? [] : debug.GetBlobBytes( source.Hash ),
								} );
							}
						}
					}

					// These are executable coordinates, not class declaration spans. Keep one earliest point per document.
					result.Add( token, locations.OrderBy( location => location.File, StringComparer.Ordinal )
						.ThenBy( location => location.Line ).ThenBy( location => location.Column )
						.DistinctBy( location => location.File, StringComparer.Ordinal ).ToArray() );
				}
				return result;
			}
			catch ( Exception error ) when ( error is IOException or BadImageFormatException or UnauthorizedAccessException )
			{
				// Optional symbols must never replace a valid type catalog with invented or partial navigation hints.
				return new();
			}
		}
	}
}
