// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Tools;
using System.Text.Json;
using Xunit;

namespace CSEngine.Scripting.Tests
{
	public class ManagedComponentManifestTests
	{
		[Fact]
		public void PublishesCompiledMetadataWithProjectRelativeSourceHints()
		{
			DirectoryInfo directory = Directory.CreateTempSubdirectory( "cse-manifest-" );
			try
			{
				string assembly = typeof( CSourceFixture ).Assembly.Location;
				var catalog = CSManagedComponentDiscovery.Read( assembly );
				var entry = Assert.Single( catalog.Components, item => item.FullName == typeof( CSourceFixture ).FullName );
				var source = Assert.Single( entry.SourceLocations );
				// The actual compiled test fixture is outside the chosen game source root.
				string manifest = Path.Combine( directory.FullName, "Saved", "catalog.json" );
				CSManagedComponentManifest.Write( assembly, directory.FullName, manifest );
				using JsonDocument document = JsonDocument.Parse( File.ReadAllText( manifest ) );
				Assert.Equal( catalog.ModuleVersionId, document.RootElement.GetProperty( "ModuleVersionId" ).GetGuid() );
				var component = document.RootElement.GetProperty( "Components" ).EnumerateArray()
					.Single( item => item.GetProperty( "FullName" ).GetString() == entry.FullName );
				Assert.Empty( component.GetProperty( "SourceLocations" ).EnumerateArray() );
				Assert.DoesNotContain( source.File, File.ReadAllText( manifest ) );
				Assert.Single( Directory.GetFiles( Path.GetDirectoryName( manifest )! ) );
			}
			finally
			{
				directory.Delete( true );
			}
		}

		[Fact]
		public void ReplacesLastGoodOnlyAfterSuccessfulDiscovery()
		{
			DirectoryInfo directory = Directory.CreateTempSubdirectory( "cse-manifest-last-good-" );
			try
			{
				string manifest = Path.Combine( directory.FullName, "catalog.json" );
				File.WriteAllText( manifest, "last good" );
				Assert.Throws<FileNotFoundException>( () => CSManagedComponentManifest.Write(
					Path.Combine( directory.FullName, "missing.dll" ), directory.FullName, manifest ) );
				Assert.Equal( "last good", File.ReadAllText( manifest ) );
				Assert.Single( Directory.GetFiles( directory.FullName ) );
				CSManagedComponentManifest.Write( typeof( CSourceFixture ).Assembly.Location, directory.FullName, manifest );
				Assert.NotEqual( "last good", File.ReadAllText( manifest ) );
				Assert.Single( Directory.GetFiles( directory.FullName ) );
			}
			finally
			{
				directory.Delete( true );
			}
		}
	}
}