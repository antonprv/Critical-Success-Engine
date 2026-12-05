// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Reflection.Metadata;
using System.Reflection.PortableExecutable;
using System.Security.Cryptography;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;

namespace CSEngine.Tools
{
	internal readonly record struct FManagedHotReloadBaseline( Guid ModuleVersionId, int VerifiedDocuments );

	/// <summary>Validates an SDK Debug capture against the assembly already running in Play.</summary>
	internal static class CSManagedHotReloadBaseline
	{
		internal static FManagedHotReloadBaseline Validate( string assemblyFile, string projectDirectory, Guid expectedModuleId,
			Action<PEReader, MetadataReader, CSharpCommandLineArguments, IReadOnlySet<string>>? retain = null )
		{
			string assembly = Path.GetFullPath( assemblyFile );
			string intermediate = Path.GetDirectoryName( assembly )!;
			string capture = Path.Combine( intermediate, "cse-hot-reload" );
			string responseFile = Path.Combine( capture, "compiler.rsp" );
			string[] expectedHashes = File.ReadAllLines( Path.Combine( capture, "artifacts.sha256" ) );
			using FileStream peFile = File.OpenRead( assembly );
			using FileStream pdbFile = File.OpenRead( Path.ChangeExtension( assembly, ".pdb" ) );
			using FileStream response = File.OpenRead( responseFile );
			if ( expectedHashes.Length != 3 || !MatchesHash( peFile, expectedHashes[ 0 ] )
				|| !MatchesHash( pdbFile, expectedHashes[ 1 ] ) || !MatchesHash( response, expectedHashes[ 2 ] ) )
			{
				throw new InvalidDataException( "The managed hot reload capture contains mixed or stale build artifacts." );
			}

			using PEReader pe = new( peFile );
			MetadataReader metadata = pe.GetMetadataReader();
			Guid moduleId = metadata.GetGuid( metadata.GetModuleDefinition().Mvid );
			if ( moduleId != expectedModuleId )
			{
				throw new InvalidDataException( "The managed hot reload capture does not match the running assembly MVID." );
			}

			using MetadataReaderProvider provider = MetadataReaderProvider.FromPortablePdbStream( pdbFile );
			MetadataReader debug = provider.GetMetadataReader();
			if ( !CSManagedComponentSourceReader.MatchesPortablePdb( pe, debug ) )
			{
				throw new InvalidDataException( "The portable PDB does not match the managed hot reload assembly." );
			}

			string root = Path.GetFullPath( projectDirectory );
			CSharpCommandLineArguments arguments = CSharpCommandLineParser.Default.Parse( [ "@" + responseFile ], root, null );
			if ( arguments.Errors.Any( diagnostic => diagnostic.Severity == DiagnosticSeverity.Error ) )
			{
				throw new InvalidDataException( "The managed hot reload compiler arguments are invalid." );
			}

			// PDB paths can only identify inputs also present in the SDK compiler capture.
			StringComparer paths = OperatingSystem.IsWindows() ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal;
			var sources = arguments.SourceFiles.Select( file => Path.GetFullPath( file.Path, root ) ).ToHashSet( paths );
			string generated = Path.Combine( intermediate, "generated" );
			if ( Directory.Exists( generated ) )
			{
				sources.UnionWith( Directory.EnumerateFiles( generated, "*.cs", SearchOption.AllDirectories ) );
			}

			if ( debug.Documents.Count == 0 )
			{
				throw new InvalidDataException( "The managed hot reload PDB has no source documents." );
			}
			foreach ( DocumentHandle handle in debug.Documents )
			{
				Document document = debug.GetDocument( handle );
				string path = Path.GetFullPath( debug.GetString( document.Name ), root );
				if ( !sources.Contains( path ) || debug.GetGuid( document.HashAlgorithm ) != CSManagedComponentSourceReader.Sha256DocumentHash
					|| !File.Exists( path ) )
				{
					throw new InvalidDataException( $"The managed hot reload source document is unavailable: {path}" );
				}
				using FileStream source = File.OpenRead( path );
				if ( !SHA256.HashData( source ).AsSpan().SequenceEqual( debug.GetBlobBytes( document.Hash ) ) )
				{
					throw new InvalidDataException( $"The managed hot reload source document has changed: {path}" );
				}
			}
			retain?.Invoke( pe, debug, arguments, sources );
			return new( moduleId, debug.Documents.Count );
		}

		private static bool MatchesHash( FileStream stream, string expected )
		{
			string actual = Convert.ToHexString( SHA256.HashData( stream ) );
			stream.Position = 0;
			return StringComparer.OrdinalIgnoreCase.Equals( actual, expected );
		}
	}
}
