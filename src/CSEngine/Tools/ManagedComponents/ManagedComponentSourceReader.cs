// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Reflection.Metadata;
using System.Reflection.Metadata.Ecma335;
using System.Reflection.PortableExecutable;
using System.Security.Cryptography;
using System.Text;

namespace CSEngine.Tools
{
	/// <summary>Optional navigation hints from a matching sidecar portable PDB, never from executing game code.</summary>
	internal static class CSManagedComponentSourceReader
	{
		internal static readonly Guid Sha256DocumentHash = new( "8829d00f-11b8-4213-878b-770e8597ac16" );
		private const int SourceByteLimit = 1024 * 1024;

		internal static string? ReadVerifiedText( string projectRoot, FManagedComponentSourceLocation location )
		{
			if ( location.ChecksumAlgorithm != Sha256DocumentHash || location.Checksum.Length != 32
				|| !Path.IsPathFullyQualified( location.File ) )
			{
				return null;
			}
			try
			{
				string root = Path.GetFullPath( projectRoot );
				string relative = Path.GetRelativePath( root, location.File );
				string[] segments = relative.Split( Path.DirectorySeparatorChar );
				if ( segments.Length < 2 || segments[ 0 ] != "Source"
					|| segments.Any( segment => segment is "" or "." or ".." || segment.Contains( ':' ) )
					|| !Path.GetExtension( relative ).Equals( ".cs", StringComparison.OrdinalIgnoreCase ) )
				{
					return null;
				}
				string path = root;
				foreach ( string segment in segments )
				{
					path = Path.Combine( path, segment );
					if ( ( File.GetAttributes( path ) & FileAttributes.ReparsePoint ) != 0 ) return null;
				}
				using FileStream stream = File.OpenRead( path );
				if ( stream.Length > SourceByteLimit ) return null;
				byte[] bytes = new byte[ (int)stream.Length ];
				stream.ReadExactly( bytes );
				if ( stream.ReadByte() != -1 || !SHA256.HashData( bytes ).AsSpan().SequenceEqual( location.Checksum ) ) return null;
				ReadOnlySpan<byte> text = bytes;
				if ( text.StartsWith( Encoding.UTF8.Preamble ) ) text = text[ Encoding.UTF8.Preamble.Length.. ];
				return new UTF8Encoding( false, true ).GetString( text );
			}
			catch ( Exception error ) when ( error is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException )
			{
				return null;
			}
		}
		internal static bool MatchesPortablePdb( PEReader pe, MetadataReader debug )
		{
			if ( debug.DebugMetadataHeader is not { Id.Length: 20 } header )
			{
				return false;
			}
			BlobContentId id = new( header.Id );
			return pe.ReadDebugDirectory().Any( entry =>
			{
				if ( entry.Type != DebugDirectoryEntryType.CodeView || !entry.IsPortableCodeView || entry.Stamp != id.Stamp )
				{
					return false;
				}
				CodeViewDebugDirectoryData data = pe.ReadCodeViewDebugDirectoryData( entry );
				return data.Guid == id.Guid && data.Age == 1;
			} );
		}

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
				if ( !MatchesPortablePdb( pe, debug ) )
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
