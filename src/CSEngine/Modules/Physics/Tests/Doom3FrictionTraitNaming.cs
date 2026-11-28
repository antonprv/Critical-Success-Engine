// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using Xunit;

namespace Physics.Tests
{
	public class Doom3FrictionTraitNaming
	{
		[Fact]
		public void LegacyConstructionUsesTheCanonicalDoom3FrictionTrait()
		{
#pragma warning disable CS0618 // Test the legacy construction name.
			IMovementTrait legacy = new Doom3FrictionTrait();
#pragma warning restore CS0618
			Type? canonical = legacy.GetType().Assembly.GetType( "Physics.CSDoom3FrictionTrait" );
			Assert.NotNull( canonical );
			Assert.IsAssignableFrom( canonical, legacy );
		}
	}
}
