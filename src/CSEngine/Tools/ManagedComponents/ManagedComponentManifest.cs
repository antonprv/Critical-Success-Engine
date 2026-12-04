// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Security.Cryptography;
using System.Text.Json;

namespace CSEngine.Tools
{
	/// <summary>Atomically publishes a host-side artifact catalog after successful discovery.</summary>
	public static class CSManagedComponentManifest
	{
		public static void Write( string assemblyFile, string projectDirectory, string manifestFile )
		{
			string assemblyPath = Path.GetFullPath( assemblyFile );
			FManagedComponentCatalog catalog = CSManagedComponentDiscovery.Read( assemblyPath );
			string root = Path.GetFullPath( projectDirectory );
			var components = catalog.Components.Select( entry => entry with
			{
				Members = CSManagedSourceDefaults.Read( root, entry ),
				SourceLocations = entry.SourceLocations.Select( location => ProjectLocationInternal( root, location ) )
					.OfType<FManagedComponentSourceLocation>().ToArray(),
			} ).ToArray();
			string? assemblyFileRelative = ProjectAssemblyInternal( root, assemblyPath );
			using FileStream assemblyStream = File.OpenRead( assemblyPath );
			string assemblySha256 = Convert.ToHexString( SHA256.HashData( assemblyStream ) ).ToLowerInvariant();

			string destination = Path.GetFullPath( manifestFile );
			Directory.CreateDirectory( Path.GetDirectoryName( destination )! );
			string temporary = destination + "." + Guid.NewGuid().ToString( "N" ) + ".tmp";
			try
			{
				using ( FileStream stream = new( temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None ) )
				{
					JsonSerializer.Serialize( stream, catalog with
					{
						AssemblyFile = assemblyFileRelative,
						AssemblySha256 = assemblySha256,
						Components = components,
					} );
					stream.Flush( flushToDisk: true );
				}
				File.Move( temporary, destination, overwrite: true );
			}
			finally
			{
				File.Delete( temporary );
			}
		}

		// The assembly identity is portable: only a project-relative artifact path is published.
		private static string? ProjectAssemblyInternal( string root, string assemblyPath )
		{
			try
			{
				if ( !Path.IsPathFullyQualified( assemblyPath ) )
				{
					return null;
				}
				string relative = Path.GetRelativePath( root, assemblyPath ).Replace( Path.DirectorySeparatorChar, '/' );
				if ( relative == ".." || relative.StartsWith( "../", StringComparison.Ordinal )
					|| Path.IsPathRooted( relative ) || relative.Contains( '\\' )
					|| relative.Split( '/' ).Any( segment => segment is "" or "." or ".." || segment.Contains( ':' ) || segment.Any( char.IsControl ) ) )
				{
					return null;
				}
				return relative;
			}
			catch ( Exception error ) when ( error is ArgumentException or NotSupportedException or IOException )
			{
				return null;
			}
		}

		// Lexically project-owned navigation hints only; a consumer must still validate filesystem access.
		private static FManagedComponentSourceLocation? ProjectLocationInternal( string root, FManagedComponentSourceLocation location )
		{
			try
			{
				if ( !Path.IsPathFullyQualified( location.File ) )
				{
					return null;
				}
				string relative = Path.GetRelativePath( root, location.File ).Replace( Path.DirectorySeparatorChar, '/' );
				if ( !relative.StartsWith( "Source/", StringComparison.Ordinal ) || relative.Contains( '\\' )
					|| relative.Split( '/' ).Any( segment => segment is "" or "." or ".." || segment.Contains( ':' ) || segment.Any( char.IsControl ) ) )
				{
					return null;
				}
				return location with { File = relative };
			}
			catch ( Exception error ) when ( error is ArgumentException or NotSupportedException )
			{
				return null;
			}
		}
	}
}
