// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Tools;
using System.Reflection;
using System.Reflection.Emit;
using System.Text.Json;
using Xunit;

namespace CSEngine.Scripting.Tests
{
	public class ManagedComponentDiscoveryTests
	{
		[Fact]
		public void PublishesExposedPrimitiveCollectionShapes()
		{
			var directory = Directory.CreateTempSubdirectory( "cse-collection-manifest-" );
			try
			{
				string file = Path.Combine( directory.FullName, "manifest.json" );
				CSManagedComponentManifest.Write( typeof( CManagedExposureFixture ).Assembly.Location, directory.FullName, file );
				using var manifest = JsonDocument.Parse( File.ReadAllText( file ) );
				var members = manifest.RootElement.GetProperty( "Components" ).EnumerateArray()
					.Single( entry => entry.GetProperty( "Name" ).GetString() == nameof( CManagedExposureFixture ) )
					.GetProperty( "Members" ).EnumerateArray()
					.ToDictionary( item => item.GetProperty( "Name" ).GetString()! );

				Assert.True( members["CustomAxes"].TryGetProperty( "ObjectMembers", out var axes ) );
				Assert.Equal( new[] { "Mode", "Nested", "Scores", "X", "Y" }, axes.EnumerateArray()
					.Select( member => member.GetProperty( "Name" ).GetString() ) );
				Assert.Equal( new[] { "Idle", "Running" }, axes[0].GetProperty( "EnumNames" ).EnumerateArray().Select( item => item.GetString() ) );
				var nested = axes[1].GetProperty( "ObjectMembers" ).EnumerateArray().ToArray();
				Assert.Equal( new[] { "Counts", "Enabled", "Lookup" }, nested
					.Select( member => member.GetProperty( "Name" ).GetString() ) );
				AssertShapeInternal( nested[0], "list", "System.Int32" );
				Assert.Equal( "System.Boolean", nested[1].GetProperty( "Type" ).GetString() );
				AssertShapeInternal( nested[2], "dictionary", "System.Int32" );
				AssertShapeInternal( axes[2], "dictionary", "System.Int32" );
				Assert.False( members["HiddenAxes"].TryGetProperty( "ObjectMembers", out _ ) );
				AssertShapeInternal( members["Scores"], "dictionary", "System.Int32" );
				AssertShapeInternal( members["Flags"], "list", "System.Boolean" );
				AssertShapeInternal( members["Labels"], "list", "System.String" );
				Assert.False( members["HiddenScores"].TryGetProperty( "Collection", out _ ) );
				Assert.False( members["NonStringKeys"].TryGetProperty( "Collection", out _ ) );
				Assert.False( members["NestedValues"].TryGetProperty( "Collection", out _ ) );
			}
			finally
			{
				directory.Delete( recursive: true );
			}
		}

		private static void AssertShapeInternal( JsonElement member, string kind, string elementType )
		{
			Assert.True( member.TryGetProperty( "Collection", out var shape ) );
			Assert.Equal( kind, shape.GetProperty( "Kind" ).GetString() );
			Assert.Equal( elementType, shape.GetProperty( "ElementType" ).GetString() );
		}

		[Fact]
		public void ReadsCompiledComponentsAndPreservesRuntimeIdentifiers()
		{
			Assembly assembly = typeof( Spinner ).Assembly;
			FManagedComponentCatalog catalog = CSManagedComponentDiscovery.Read( assembly.Location );
			FManagedComponentDeclaration spinner = Assert.Single( catalog.Components, entry => entry.FullName == typeof( Spinner ).FullName );
			Assert.Equal( "Spinner", spinner.Name );
			Assert.Equal( "Spin Driver", spinner.DisplayName );
			Assert.Contains( "Spinner", spinner.ScriptAliases );
			Assert.Equal( assembly.GetName().Name, catalog.AssemblyName );
			Assert.Equal( assembly.ManifestModule.ModuleVersionId, catalog.ModuleVersionId );
			Assert.Contains( catalog.Components, entry => entry.FullName == typeof( Collector ).FullName );
			Assert.DoesNotContain( catalog.Components, entry => entry.FullName == typeof( NotAComponent ).FullName );
			Assert.DoesNotContain( catalog.Components, entry => entry.FullName == typeof( COpenComponent<> ).FullName );
			Assert.DoesNotContain( catalog.Components, entry => entry.FullName == typeof( CPrivateConstructor ).FullName );
			Assert.DoesNotContain( catalog.Components, entry => entry.FullName == typeof( CInternalComponent ).FullName );

			CSScriptRegistry registry = new();
			registry.Register( assembly );
			Assert.Null( registry.Find( typeof( COpenComponent<> ).FullName! ) );
			foreach ( FManagedComponentDeclaration entry in catalog.Components )
			{
				Assert.Equal( entry.FullName, registry.Find( entry.FullName )?.FullName );
				foreach ( string alias in entry.ScriptAliases )
				{
					Assert.Equal( entry.FullName, registry.Find( alias )?.FullName );
				}
			}
			Assert.Equal(
				registry.Names.OrderBy( name => name, StringComparer.Ordinal ),
				catalog.Components.SelectMany( entry => entry.ScriptAliases.Append( entry.FullName ) ).Distinct().OrderBy( name => name, StringComparer.Ordinal ) );
		}


		[Fact]
		public void ScriptingSdkExportsInspectorMemberAttributes()
		{
			Assembly sdk = typeof( Component ).Assembly;
			Type? expose = sdk.GetType( "CSEngine.ExposeAttribute" );
			Type? exposeAs = sdk.GetType( "CSEngine.ExposeAsAttribute" );
			Assert.NotNull( expose );
			Assert.NotNull( exposeAs );
			foreach ( Type type in new[] { expose, exposeAs } )
			{
				Assert.True( type.IsPublic );
				Assert.True( typeof( Attribute ).IsAssignableFrom( type ) );
				Assert.Equal( AttributeTargets.Field | AttributeTargets.Property,
					type.GetCustomAttribute<AttributeUsageAttribute>()!.ValidOn );
			}
			Assert.NotNull( expose.GetConstructor( Type.EmptyTypes ) );
			var alias = exposeAs.GetConstructor( [ typeof( string ) ] );
			Assert.NotNull( alias );
			Assert.Equal( "HUD label", exposeAs.GetProperty( "Name" )!.GetValue( alias.Invoke( [ "HUD label" ] ) ) );
		}

		[Fact]
		public void SeparatesInspectorExposureFromMemberWriteEligibility()
		{
			FManagedComponentDeclaration entry = Assert.Single(
				CSManagedComponentDiscovery.Read( typeof( CManagedExposureFixture ).Assembly.Location ).Components,
				component => component.FullName == typeof( CManagedExposureFixture ).FullName );

			FManagedComponentMember health = Assert.Single( entry.Members, member => member.Name == "Health" );
			Assert.True( health.Exposed );
			Assert.Null( health.DisplayName );
			Assert.True( health.Writable );
			Assert.Equal( new FManagedSliderBounds( 0, 100 ), health.Slider );
			Assert.Equal( new FManagedSliderBounds( -0.5, 1.5 ), Assert.Single( entry.Members, member => member.Name == "Gain" ).Slider );
			Assert.Null( Assert.Single( entry.Members, member => member.Name == "InvalidSlider" ).Slider );
			Assert.Null( Assert.Single( entry.Members, member => member.Name == "ReversedSlider" ).Slider );
			Assert.Null( Assert.Single( entry.Members, member => member.Name == "WrongSliderType" ).Slider );
			Assert.Null( Assert.Single( entry.Members, member => member.Name == "NonFiniteSlider" ).Slider );
			Assert.Null( Assert.Single( entry.Members, member => member.Name == "CollapsedSlider" ).Slider );

			FManagedComponentMember hidden = Assert.Single( entry.Members, member => member.Name == "Hidden" );
			Assert.False( hidden.Exposed );
			Assert.True( hidden.Writable );
			Assert.Null( hidden.Slider );
			Assert.Equal( "Vector2", Assert.Single( entry.Members, member => member.Name == "CustomAxes" ).DisplayHint );
			Assert.Null( Assert.Single( entry.Members, member => member.Name == "HiddenAxes" ).DisplayHint );
			Assert.Null( Assert.Single( entry.Members, member => member.Name == "UnknownDisplay" ).DisplayHint );

			FManagedComponentMember alias = Assert.Single( entry.Members, member => member.Name == "HudLabel" );
			Assert.True( alias.Exposed );
			Assert.Equal( "HUD Label", alias.DisplayName );
			Assert.True( alias.Writable );

			FManagedComponentMember readOnly = Assert.Single( entry.Members, member => member.Name == "ReadOnly" );
			Assert.True( readOnly.Exposed );
			Assert.Null( readOnly.DisplayName );
			Assert.False( readOnly.Writable );
			Assert.Equal( new[] { "Idle", "Running" }, Assert.Single( entry.Members, member => member.Name == "Mode" ).EnumNames );
			Assert.Equal( new[] { "Idle", "Running" }, Assert.Single( entry.Members, member => member.Name == "OptionalMode" ).EnumNames );
			Assert.Null( Assert.Single( entry.Members, member => member.Name == "HiddenMode" ).EnumNames );
		}

		[Fact]
		public void RejectsOpenGenericComponentsInTheRuntimeRegistry()
		{
			CSScriptRegistry registry = new();
			registry.Register( typeof( COpenComponent<> ).Assembly );
			Assert.Null( registry.Find( typeof( COpenComponent<> ).FullName! ) );
		}

		[Fact]
		public void ReadsMetadataWithoutExecutingInitializersAndKeepsNamespaceIdentity()
		{
			WithAssemblyInternal( [ ("Moon.Same", new[] { "OldMoon" }), ("Sun.Same", Array.Empty<string>()) ], ( path, assembly ) =>
			{
				FManagedComponentCatalog catalog = CSManagedComponentDiscovery.Read( path );
				Assert.Equal( 2, catalog.Components.Length );
				Assert.Equal( assembly.ManifestModule.ModuleVersionId, catalog.ModuleVersionId );
				CSScriptRegistry registry = new();
				registry.Register( assembly );
				Assert.Equal( "Moon.Same", Assert.Single( catalog.Components, entry => entry.ScriptAliases.Contains( "OldMoon" ) ).FullName );
				Assert.Equal( registry.Find( "Same" )!.FullName, Assert.Single( catalog.Components, entry => entry.ScriptAliases.Contains( "Same" ) ).FullName );
				Assert.All( catalog.Components, entry => Assert.NotNull( registry.Find( entry.FullName ) ) );
			} );
		}

		[Theory]
		[InlineData( " " )]
		[InlineData( "Old,Name" )]
		[InlineData( "Second" )]
		[InlineData( "Former" )]
		public void RejectsInvalidAndConflictingAliases( string alias )
		{
			WithAssemblyInternal( [ ("First", new[] { alias }), ("Second", new[] { "Former" }) ], ( path, assembly ) =>
			{
				Assert.Throws<InvalidOperationException>( () => CSManagedComponentDiscovery.Read( path ) );
				Assert.Throws<InvalidOperationException>( () => new CSScriptRegistry().Register( assembly ) );
			} );
		}

		[Fact]
		public void ReadsLegacyMetadataWithoutOptionalAttributes()
		{
			DirectoryInfo directory = Directory.CreateTempSubdirectory( "cse-legacy-components-" );
			try
			{
				PersistedAssemblyBuilder builder = new( new AssemblyName( "CSEngine.Scripting" ), typeof( object ).Assembly );
				ModuleBuilder module = builder.DefineDynamicModule( "Legacy" );
				TypeBuilder baseType = module.DefineType( "CSEngine.Component", TypeAttributes.Public | TypeAttributes.Abstract );
				baseType.DefineDefaultConstructor( MethodAttributes.Family );
				TypeBuilder derived = module.DefineType( "Legacy.Driver", TypeAttributes.Public, baseType.CreateType() );
				derived.DefineDefaultConstructor( MethodAttributes.Public );
				derived.CreateType();
				string path = Path.Combine( directory.FullName, "CSEngine.Scripting.dll" );
				builder.Save( path );
				FManagedComponentDeclaration entry = Assert.Single( CSManagedComponentDiscovery.Read( path ).Components );
				Assert.Equal( "Legacy.Driver", entry.FullName );
				Assert.Null( entry.DisplayName );
				Assert.Equal( new[] { "Driver" }, entry.ScriptAliases );
			}
			finally
			{
				directory.Delete( true );
			}
		}

		[Fact]
		public void RejectsMissingEngineDependencyRatherThanPublishingAnEmptyCatalog()
		{
			DirectoryInfo directory = Directory.CreateTempSubdirectory( "cse-missing-scripting-" );
			try
			{
				string path = Path.Combine( directory.FullName, "Game.dll" );
				File.Copy( typeof( Spinner ).Assembly.Location, path );
				Assert.Throws<FileNotFoundException>( () => CSManagedComponentDiscovery.Read( path ) );
			}
			finally
			{
				directory.Delete( true );
			}
		}

		private static void WithAssemblyInternal( (string Name, string[] Aliases)[] definitions, Action<string, Assembly> check )
		{
			DirectoryInfo directory = Directory.CreateTempSubdirectory( "cse-managed-components-" );
			try
			{
				string engine = typeof( Component ).Assembly.Location;
				foreach ( string name in new[] { "CSEngine.Scripting.dll", "CSEngine.DI.dll", "CSEngine.DataStream.dll", "FastMath.dll" } )
				{
					File.Copy( Path.Combine( Path.GetDirectoryName( engine )!, name ), Path.Combine( directory.FullName, name ) );
				}
				string assemblyName = "CatalogFixture" + Guid.NewGuid().ToString( "N" );
				PersistedAssemblyBuilder builder = new( new AssemblyName( assemblyName ), typeof( object ).Assembly );
				ModuleBuilder module = builder.DefineDynamicModule( assemblyName );
				ConstructorInfo attribute = typeof( ScriptAliasAttribute ).GetConstructor( [ typeof( string ) ] )!;
				foreach ( var definition in definitions )
				{
					TypeBuilder type = module.DefineType( definition.Name, TypeAttributes.Public | TypeAttributes.Sealed, typeof( CScriptComponent ) );
					type.DefineDefaultConstructor( MethodAttributes.Public );
					ILGenerator initializer = type.DefineTypeInitializer().GetILGenerator();
					initializer.Emit( OpCodes.Ldstr, "Discovery must not execute a component initializer." );
					initializer.Emit( OpCodes.Newobj, typeof( InvalidOperationException ).GetConstructor( [ typeof( string ) ] )! );
					initializer.Emit( OpCodes.Throw );
					foreach ( string alias in definition.Aliases )
					{
						type.SetCustomAttribute( new CustomAttributeBuilder( attribute, [ alias ] ) );
					}
					type.CreateType();
				}
				TypeBuilder fakeBase = module.DefineType( "CSEngine.Component", TypeAttributes.Public );
				fakeBase.DefineDefaultConstructor( MethodAttributes.Public );
				Type fake = fakeBase.CreateType();
				TypeBuilder fakeChild = module.DefineType( "FakeComponent", TypeAttributes.Public, fake );
				fakeChild.DefineDefaultConstructor( MethodAttributes.Public );
				fakeChild.CreateType();
				string path = Path.Combine( directory.FullName, assemblyName + ".dll" );
				builder.Save( path );
				check( path, Assembly.Load( File.ReadAllBytes( path ) ) );
			}
			finally
			{
				directory.Delete( true );
			}
		}
	}

	public class COpenComponent<TValue> : CScriptComponent
	{
	}

	public sealed class CPrivateConstructor : CScriptComponent
	{
		private CPrivateConstructor()
		{
		}
	}

	internal sealed class CInternalComponent : CScriptComponent
	{
	}

	public sealed class CManagedExposureFixture : CScriptComponent
	{
		[Expose] public Dictionary<string, int> Scores = new();
		[Expose] public List<bool> Flags = new();
		[Expose] public string[] Labels = [];
		public Dictionary<string, int> HiddenScores = new();
		[Expose] public Dictionary<int, int> NonStringKeys = new();
		[Expose] public Dictionary<string, List<int>> NestedValues = new();

		[Expose]
		[InspectorSlider( 0, 100 )]
		public int Health;
		[Expose, InspectorSlider( -0.5, 1.5 )]
		public double Gain { get; set; }
		[Expose, InspectorSlider( 0.5, 10 )]
		public int InvalidSlider;
		[Expose, InspectorSlider( 2, 1 )]
		public double ReversedSlider;
		[Expose, InspectorSlider( 0, 1 )]
		public string WrongSliderType = "";
		[Expose, InspectorSlider( double.NaN, 1 )]
		public double NonFiniteSlider;
		[Expose, InspectorSlider( 1, 1.00000001 )]
		public float CollapsedSlider;
		public enum EMode { Running = 2, Idle = 0 }

		[Expose]
		public EMode Mode;
		[Expose]
		public EMode? OptionalMode { get; set; }
		public EMode HiddenMode;

		[InspectorSlider( 0, 100 )]
		public int Hidden;

		public sealed class FTestAxes
		{
			public double X;
			public double Y;
			public EMode? Mode;
			public Dictionary<string, int> Scores = new();
			public FTestAxes? Parent;
			public FTestNestedSettings Nested = new();
			public readonly double Constant;
		}

		public sealed class FTestNestedSettings
		{
			public int[] Counts = [];
			public bool Enabled;
			public Dictionary<string, int> Lookup = new();
			public FTestAxes? Parent;
		}

		[Expose, InspectorDisplay( "Vector2" )]
		public FTestAxes CustomAxes = new();
		[InspectorDisplay( "Vector2" )]
		public FTestAxes HiddenAxes = new();
		[Expose, InspectorDisplay( "Unknown" )]
		public FTestAxes UnknownDisplay = new();

		[ExposeAs( "HUD Label" )]
		public string HudLabel { get; set; } = "";

		[Expose]
		public int ReadOnly { get; private set; }

		[Expose]
		public readonly int Locked;
	}
}
