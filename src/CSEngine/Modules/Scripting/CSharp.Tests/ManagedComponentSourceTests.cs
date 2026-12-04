// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Tools;
using Xunit;

namespace CSEngine.Scripting.Tests
{
	public class ManagedComponentSourceTests
	{
		[Fact]
		public void ReadsSourceLocationsFromTheMatchingCompiledPdb()
		{
			var catalog = CSManagedComponentDiscovery.Read( typeof( CSourceFixture ).Assembly.Location );
			var entry = Assert.Single( catalog.Components, component => component.FullName == typeof( CSourceFixture ).FullName );
			var location = Assert.Single( entry.SourceLocations );
			Assert.Equal( "ManagedComponentSourceTests.cs", Path.GetFileName( location.File ) );
			Assert.True( location.Line > 0 );
			Assert.True( location.Column > 0 );
			Assert.Equal( new Guid( "8829d00f-11b8-4213-878b-770e8597ac16" ), location.ChecksumAlgorithm );
			Assert.Equal( System.Security.Cryptography.SHA256.HashData( File.ReadAllBytes( location.File ) ), location.Checksum );
			Assert.DoesNotContain( entry.SourceLocations, source => source.File.EndsWith( "Component.cs", StringComparison.Ordinal ) );
		}

		[Theory]
		[InlineData( true )]
		[InlineData( false )]
		public void ReadsOnlyMatchingProjectSource( bool modify )
		{
			var catalog = CSManagedComponentDiscovery.Read( typeof( CSourceFixture ).Assembly.Location );
			var component = Assert.Single( catalog.Components, entry => entry.FullName == typeof( CSourceFixture ).FullName );
			var original = Assert.Single( component.SourceLocations );
			DirectoryInfo directory = Directory.CreateTempSubdirectory( "cse-verified-source-" );
			try
			{
				string copy = Path.Combine( directory.CreateSubdirectory( "Source" ).FullName, "Fixture.cs" );
				File.Copy( original.File, copy );
				if ( modify ) File.AppendAllText( copy, "\n// changed after compilation" );
				var source = original with { File = copy };
				string? text = CSManagedComponentSourceReader.ReadVerifiedText( directory.FullName, source );
				Assert.Equal( modify ? null : File.ReadAllText( original.File ), text );
				Assert.Null( CSManagedComponentSourceReader.ReadVerifiedText( directory.FullName, original ) );
				var members = CSManagedSourceDefaults.Read( directory.FullName, component with { SourceLocations = [source] } );
				Assert.Equal( modify ? null : "Running", Assert.Single( members, member => member.Name == "Mode" ).EnumDefault );
				Assert.Equal( modify ? null : "[true,false]", Assert.Single( members, member => member.Name == "Flags" ).CollectionDefault?.GetRawText() );
				Assert.Equal( modify ? null : "{\"level\":-7}", Assert.Single( members, member => member.Name == "Scores" ).CollectionDefault?.GetRawText() );
				Assert.Equal( modify ? null : "[]", Assert.Single( members, member => member.Name == "Empty" ).CollectionDefault?.GetRawText() );
				Assert.Null( Assert.Single( members, member => member.Name == "Computed" ).CollectionDefault );
				Assert.Null( Assert.Single( members, member => member.Name == "Spread" ).CollectionDefault );
				var offset = Assert.Single( members, member => member.Name == "Offset" ).VectorDefault;
				if ( modify ) Assert.Null( offset );
				else Assert.Equal( new Dictionary<string, float> { [ "X" ] = 1.5f, [ "Y" ] = -2f }, offset );
				var direction = Assert.Single( members, member => member.Name == "Direction" ).VectorDefault;
				if ( modify ) Assert.Null( direction );
				else Assert.Equal( new Dictionary<string, float> { [ "X" ] = 0f, [ "Y" ] = 2f, [ "Z" ] = -3.25f }, direction );
				Assert.Null( Assert.Single( members, member => member.Name == "ComputedVector" ).VectorDefault );
				Assert.Equal( modify ? null : -3d, Assert.Single( members, member => member.Name == "SliderValue" ).Slider?.Default );
				Assert.Null( Assert.Single( members, member => member.Name == "ComputedSlider" ).Slider?.Default );
				Assert.Null( Assert.Single( members, member => member.Name == "Hidden" ).CollectionDefault );
			}
			finally
			{
				directory.Delete( true );
			}
		}

		[Theory]
		[InlineData( "missing" )]
		[InlineData( "mismatched" )]
		[InlineData( "corrupt" )]
		public void OptionalInvalidSymbolsNeverInventSourceLocations( string mode )
		{
			DirectoryInfo directory = Directory.CreateTempSubdirectory( "cse-component-source-" );
			try
			{
				string assembly = typeof( CSourceFixture ).Assembly.Location;
				string original = Path.GetDirectoryName( assembly )!;
				foreach ( string name in new[] { Path.GetFileName( assembly ), "CSEngine.Scripting.dll", "CSEngine.DI.dll", "CSEngine.DataStream.dll", "FastMath.dll" } )
				{
					File.Copy( Path.Combine( original, name ), Path.Combine( directory.FullName, name ) );
				}
				string copy = Path.Combine( directory.FullName, Path.GetFileName( assembly ) );
				string pdb = Path.ChangeExtension( copy, ".pdb" );
				if ( mode == "mismatched" )
				{
					File.Copy( Path.ChangeExtension( typeof( Component ).Assembly.Location, ".pdb" ), pdb );
				}
				else if ( mode == "corrupt" )
				{
					File.WriteAllBytes( pdb, [ 1, 2, 3, 4 ] );
				}
				var catalog = CSManagedComponentDiscovery.Read( copy );
				var entry = Assert.Single( catalog.Components, component => component.FullName == typeof( CSourceFixture ).FullName );
				Assert.Empty( entry.SourceLocations );
				Assert.Equal( typeof( CSourceFixture ).Assembly.ManifestModule.ModuleVersionId, catalog.ModuleVersionId );
			}
			finally
			{
				directory.Delete( true );
			}
		}
	}

	public sealed class CSourceFixture : CScriptComponent
	{
		public enum EMode { Idle, Running }
		[Expose]
		public EMode Mode = EMode.Running;
		[Expose]
		public bool[] Flags = [ true, false ];
		[Expose]
		public Dictionary<string, int> Scores = new() { [ "level" ] = -7 };
		[Expose]
		public List<string> Empty = new();
		[Expose]
		public List<int> Computed = Build();
		[Expose]
		public List<int> Spread = [ 1, .. Build() ];
		public List<int> Hidden = [ 1 ];
		[Expose]
		public System.Numerics.Vector2 Offset = new( 1.5f, -2 );
		[Expose]
		public System.Numerics.Vector3 Direction = new( 0, 2, -3.25f );
		[Expose]
		public System.Numerics.Vector3 ComputedVector = new( 1, 2, MathF.Abs( -3 ) );
		[Expose, InspectorSlider( -10, 10 )]
		public int SliderValue = -3;
		[Expose, InspectorSlider( 0, 10 )]
		public double ComputedSlider = Math.Abs( -3 );
		private static List<int> Build() => [ 2 ];
		public override void Awake() => throw new InvalidOperationException( "Source discovery must not execute methods." );
	}
}
