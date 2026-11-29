// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using Xunit;
using System.Reflection;
using System.Reflection.Emit;

#pragma warning disable CS0618 // The test is the legacy construction name.

namespace CSEngine.Scripting.Tests
{
	public class ScriptRegistryNaming
	{
		private static Assembly MakeAssemblyInternal( params (string Name, string[] Aliases)[] definitions )
		{
			PersistedAssemblyBuilder assembly = new( new AssemblyName( "AliasTests" + Guid.NewGuid().ToString( "N" ) ), typeof( object ).Assembly );
			ModuleBuilder module = assembly.DefineDynamicModule( "Components" );
			ConstructorInfo attribute = typeof( ScriptAliasAttribute ).GetConstructor( new[] { typeof( string ) } )!;
			foreach ( var definition in definitions )
			{
				TypeBuilder type = module.DefineType( definition.Name, TypeAttributes.Public | TypeAttributes.Sealed, typeof( CScriptComponent ) );
				type.DefineDefaultConstructor( MethodAttributes.Public );
				foreach ( string alias in definition.Aliases )
				{
					type.SetCustomAttribute( new CustomAttributeBuilder( attribute, new object[] { alias } ) );
				}
				type.CreateType();
			}
			using MemoryStream stream = new();
			assembly.Save( stream );
			return Assembly.Load( stream.ToArray() );
		}

		[Fact]
		public void RejectsAliasesThatShadowCanonicalNamesOrOtherAliases()
		{
			CSScriptRegistry registry = new();
			registry.Register( typeof( ScriptHostTests ).Assembly );
			Assembly conflict = MakeAssemblyInternal( ("CCollision", new[] { "Spinner" }) );
			Assert.Throws<InvalidOperationException>( () => registry.Register( conflict ) );
			Assert.Same( typeof( Spinner ), registry.Find( "Spinner" ) );
			Assert.Null( registry.Find( "CCollision" ) );
			Assert.Throws<InvalidOperationException>( () => registry.Register( MakeAssemblyInternal(
				("CFirst", new[] { "Former" }), ("CSecond", new[] { "Former" }) ) ) );
			Assert.Null( registry.Find( "Former" ) );
			Assert.Null( registry.Find( "CFirst" ) );
			Assert.Throws<InvalidOperationException>( () => registry.Register( MakeAssemblyInternal(
				("CFirst", new[] { "CSecond" }), ("CSecond", Array.Empty<string>()) ) ) );
			Assert.Null( registry.Find( "CSecond" ) );
		}

		[Fact]
		public void RejectsInvalidAliasesAndLaterCanonicalCollisions()
		{
			CSScriptRegistry registry = new();
			Assert.Throws<InvalidOperationException>( () => registry.Register( MakeAssemblyInternal(
				("CInvalid", new[] { " " }) ) ) );
			Assert.Null( registry.Find( "CInvalid" ) );
			Assert.Throws<InvalidOperationException>( () => registry.Register( MakeAssemblyInternal(
				("CInvalidWire", new[] { "Former,Other" }) ) ) );
			Assert.Null( registry.Find( "CInvalidWire" ) );
			registry.Register( MakeAssemblyInternal( ("COriginal", new[] { "Former", "Former" }) ) );
			Type? original = registry.Find( "COriginal" );
			Assert.NotNull( original );
			Assert.Same( original, registry.Find( "Former" ) );
			Assert.Single( registry.Names, name => name == "Former" );
			Assert.Throws<InvalidOperationException>( () => registry.Register( MakeAssemblyInternal(
				("CNew", Array.Empty<string>()), ("Former", Array.Empty<string>()) ) ) );
			Assert.Same( original, registry.Find( "Former" ) );
			Assert.Null( registry.Find( "CNew" ) );
		}

		[Fact]
		public void LegacyScriptRegistryBuildsTheCanonicalRegistry()
		{
			Type legacy = typeof( ScriptRegistry );
			Type? canonical = legacy.Assembly.GetType( "CSEngine.CSScriptRegistry" );
			Assert.NotNull( canonical );
			Assert.True( canonical!.IsAssignableFrom( legacy ) );
			ScriptRegistry registry = new ScriptRegistry();
			Assert.IsAssignableFrom( canonical, registry );
			registry.Register( typeof( ScriptHostTests ).Assembly );
			Assert.Equal( typeof( Spinner ), registry.Find( "Spinner" ) );
			Assert.Equal( typeof( Spinner ), registry.Find( "CSEngine.Scripting.Tests.Spinner" ) );
			Assert.Null( registry.Find( "Nothing" ) );
		}
	}
}