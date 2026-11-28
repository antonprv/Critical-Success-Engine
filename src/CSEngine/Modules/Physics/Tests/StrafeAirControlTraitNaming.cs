// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using Xunit;

namespace Physics.Tests
{
	public class StrafeAirControlTraitNaming
	{
		[Fact]
		public void LegacyConstructionUsesTheCanonicalAirControlTrait()
		{
#pragma warning disable CS0618 // Test the legacy construction name.
			IMovementTrait legacy = new StrafeAirControlTrait();
#pragma warning restore CS0618
			Type? canonical = legacy.GetType().Assembly.GetType( "Physics.CSStrafeAirControlTrait" );
			Assert.NotNull( canonical );
			Assert.IsAssignableFrom( canonical, legacy );
		}
	}
}
