// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using Xunit;

#pragma warning disable CS0618 // The test is the legacy construction name.

namespace CSEngine.Scripting.Tests
{
	public class EntityNaming
	{
		[Fact]
		public void LegacyEntityBuildsTheCanonicalEntity()
		{
			Type legacy = typeof( Entity );
			Type? canonical = legacy.Assembly.GetType( "CSEngine.CSEntity" );
			Assert.NotNull( canonical );
			Assert.True( canonical!.IsAssignableFrom( legacy ) );
			CSScriptHost host = new CSScriptHost();
			Entity built = new Entity( host.Engine, 7, "Wheel" );
			Assert.IsAssignableFrom( canonical, built );
			Assert.Equal( 7, built.Id );
			Assert.Equal( "Wheel", built.Name );
			Assert.NotNull( built.Transform );
			Assert.Empty( built.Components );
			var found = host.Engine.World.Get( 7, "Wheel" );
			Assert.Equal( "CSEngine.CSEntity", found.GetType().FullName );
			Assert.Equal( 7, found.Id );
			Assert.Equal( "Wheel", found.Name );
			Assert.Same( found, host.Engine.World.Find( "Wheel" ) );
		}
	}
}