// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using Xunit;

namespace Physics.Tests
{
	public class Doom3AccelerateTraitNaming
	{
		[Fact]
		public void LegacyConstructionUsesTheCanonicalDoom3AccelerationTrait()
		{
#pragma warning disable CS0618 // Test the legacy construction name.
			IMovementTrait legacy = new Doom3AccelerateTrait();
#pragma warning restore CS0618
			Type? canonical = legacy.GetType().Assembly.GetType( "Physics.CSDoom3AccelerateTrait" );
			Assert.NotNull( canonical );
			Assert.IsAssignableFrom( canonical, legacy );
		}
	}
}
