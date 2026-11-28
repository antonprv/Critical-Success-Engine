// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using Xunit;

namespace Physics.Tests
{
	public class QuakeAirStrafeTraitNaming
	{
		[Fact]
		public void LegacyConstructionUsesTheCanonicalAirStrafeTrait()
		{
#pragma warning disable CS0618 // Test the legacy construction name.
			IMovementTrait legacy = new QuakeAirStrafeTrait();
#pragma warning restore CS0618
			Type? canonical = legacy.GetType().Assembly.GetType( "Physics.CSQuakeAirStrafeTrait" );
			Assert.NotNull( canonical );
			Assert.IsAssignableFrom( canonical, legacy );
		}
	}
}
