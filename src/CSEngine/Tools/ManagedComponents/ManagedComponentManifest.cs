// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Text.Json;

namespace CSEngine.Tools
{
	/// <summary>Atomically publishes a host-side artifact catalog after successful discovery.</summary>
	public static class CSManagedComponentManifest
	{
		public static void Write( string assemblyFile, string projectDirectory, string manifestFile )
		{
			FManagedComponentCatalog catalog = CSManagedComponentDiscovery.Read( assemblyFile );
			string root = Path.GetFullPath( projectDirectory );
			var components = catalog.Components.Select( entry => entry with
			{
				SourceLocations = entry.SourceLocations.Select( location => ProjectLocationInternal( root, location ) )
					.OfType<FManagedComponentSourceLocation>().ToArray(),
			} ).ToArray();

			string destination = Path.GetFullPath( manifestFile );
			Directory.CreateDirectory( Path.GetDirectoryName( destination )! );
			string temporary = destination + "." + Guid.NewGuid().ToString( "N" ) + ".tmp";
			try
			{
				using ( FileStream stream = new( temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None ) )
				{
					JsonSerializer.Serialize( stream, catalog with { Components = components } );
					stream.Flush( flushToDisk: true );
				}
				File.Move( temporary, destination, overwrite: true );
			}
			finally
			{
				File.Delete( temporary );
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