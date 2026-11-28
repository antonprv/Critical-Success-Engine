// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using Xunit;

namespace Physics.Tests
{
	public class RemainingMovementTraitNaming
	{
		[Theory]
#pragma warning disable CS0618 // Verify the previous construction names.
		[InlineData( typeof( Doom3JumpTrait ), "Physics.CSDoom3JumpTrait" )]
		[InlineData( typeof( HybridGroundTrait ), "Physics.CSHybridGroundTrait" )]
		[InlineData( typeof( LerpAirControlTrait ), "Physics.CSLerpAirControlTrait" )]
		[InlineData( typeof( GroundFrictionTrait ), "Physics.CSGroundFrictionTrait" )]
		[InlineData( typeof( RealisticGroundAccelTrait ), "Physics.CSRealisticGroundAccelTrait" )]
		[InlineData( typeof( SmoothStopTrait ), "Physics.CSSmoothStopTrait" )]
#pragma warning restore CS0618
		public void LegacyTypeConstructsTheCanonicalTrait( Type legacy, string canonicalName )
		{
			Type? canonical = legacy.Assembly.GetType( canonicalName );
			Assert.NotNull( canonical );
			Assert.IsAssignableFrom( canonical, Activator.CreateInstance( legacy ) );
		}
	}
}
