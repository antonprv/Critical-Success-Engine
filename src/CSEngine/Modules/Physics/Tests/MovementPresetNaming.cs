// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using Xunit;

namespace Physics.Tests
{
	public class MovementPresetNaming
	{
		[Fact]
		public void LegacyPresetNameIsTheCanonicalEnum()
		{
			Type legacy = typeof( MovementPreset );
			Type? canonical = legacy.Assembly.GetType( "Physics.EMovementPreset" );
			Assert.NotNull( canonical );
			Assert.Same( legacy, canonical );
		}

		[Fact]
		public void PresetWireOrdinalsStayInDeclarationOrder()
		{
			Assert.Equal( 0, (int)MovementPreset.Custom );
			Assert.Equal( 1, (int)MovementPreset.Quake );
			Assert.Equal( 2, (int)MovementPreset.Realistic );
			Assert.Equal( 3, (int)MovementPreset.Hybrid );
			Assert.Equal( 4, (int)MovementPreset.Doom3 );
			Assert.Equal( 5, (int)MovementPreset.QuakeStrafeDoom2016 );
		}
	}
}
