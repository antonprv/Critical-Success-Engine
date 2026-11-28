// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using Xunit;

#pragma warning disable CS0618 // Verify the original world contract.

namespace CSEngine.Scripting.Tests
{
	public class WorldNaming
	{
		[Fact]
		public void LegacyAndCanonicalWorldShareEntitiesAndContainerBinding()
		{
			CSScriptHost host = new CSScriptHost();
			World legacy = host.Engine.World;
			Type? canonical = typeof( World ).Assembly.GetType( "CSEngine.CSWorld" );
			Assert.NotNull( canonical );
			Assert.IsAssignableFrom( canonical!, legacy );
			CSEntity entity = legacy.Get( 7, "Wheel" );
			Assert.Same( entity, legacy.Find( "Wheel" ) );
			Assert.Same( entity, legacy.Get( 7 ) );
			Assert.Null( legacy.Get( 8 ) );
			Assert.Same( legacy, host.Container.Resolve<World>() );
			Assert.Same( legacy, host.Container.Resolve<CSWorld>() );
		}
	}
}
