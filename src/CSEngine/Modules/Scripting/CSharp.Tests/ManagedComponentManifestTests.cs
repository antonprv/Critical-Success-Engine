// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Tools;
using System.Security.Cryptography;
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

		[Fact]
		public void IncludesRelativeAssemblyIdentityAndHashForProjectOwnedArtifacts()
		{
			DirectoryInfo directory = Directory.CreateTempSubdirectory( "cse-manifest-artifact-" );
			try
			{
				string original = typeof( CSourceFixture ).Assembly.Location;
				string output = Path.Combine( directory.FullName, "Binaries", "Scripts", "Debug",
					"net10.0", "browser-wasm" );
				Directory.CreateDirectory( output );
				foreach ( string dependency in Directory.EnumerateFiles(
					Path.GetDirectoryName( original )!, "*.dll" ) )
				{
					File.Copy( dependency, Path.Combine( output, Path.GetFileName( dependency ) ), overwrite: true );
				}
				string assembly = Path.Combine( output, Path.GetFileName( original ) );
				string manifest = Path.Combine( directory.FullName, "Saved", "Cache", "Managed",
					"Game.csproj", "Catalog", "Debug.json" );
				CSManagedComponentManifest.Write( assembly, directory.FullName, manifest );
				using JsonDocument document = JsonDocument.Parse( File.ReadAllText( manifest ) );
				Assert.Equal(
					"Binaries/Scripts/Debug/net10.0/browser-wasm/" + Path.GetFileName( assembly ),
					document.RootElement.GetProperty( "AssemblyFile" ).GetString() );
				Assert.Equal(
					Convert.ToHexString( SHA256.HashData( File.ReadAllBytes( assembly ) ) ).ToLowerInvariant(),
					document.RootElement.GetProperty( "AssemblySha256" ).GetString() );
				JsonElement component = Assert.Single(
					document.RootElement.GetProperty( "Components" ).EnumerateArray(),
					entry => entry.GetProperty( "FullName" ).GetString() == typeof( CManagedExposureFixture ).FullName );
				JsonElement health = Assert.Single(
					component.GetProperty( "Members" ).EnumerateArray(),
					member => member.GetProperty( "Name" ).GetString() == "Health" );
				Assert.True( health.GetProperty( "Exposed" ).GetBoolean() );
				Assert.Null( health.GetProperty( "DisplayName" ).GetString() );
				JsonElement hidden = Assert.Single(
					component.GetProperty( "Members" ).EnumerateArray(),
					member => member.GetProperty( "Name" ).GetString() == "Hidden" );
				Assert.False( hidden.GetProperty( "Exposed" ).GetBoolean() );
				JsonElement alias = Assert.Single(
					component.GetProperty( "Members" ).EnumerateArray(),
					member => member.GetProperty( "Name" ).GetString() == "HudLabel" );
				Assert.True( alias.GetProperty( "Exposed" ).GetBoolean() );
				Assert.Equal( "HUD Label", alias.GetProperty( "DisplayName" ).GetString() );
				JsonElement readOnly = Assert.Single(
					component.GetProperty( "Members" ).EnumerateArray(),
					member => member.GetProperty( "Name" ).GetString() == "ReadOnly" );
				Assert.True( readOnly.GetProperty( "Exposed" ).GetBoolean() );
				Assert.False( readOnly.GetProperty( "Writable" ).GetBoolean() );
			}
			finally
			{
				directory.Delete( true );
			}
		}
	}
}