// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using Xunit;

namespace Physics.Tests
{
	public class MovementProfileNaming
	{
		[Fact]
		public void LegacyProfileNameIsTheCanonicalStruct()
		{
			Type legacy = typeof( MovementProfile );
			Type? canonical = legacy.Assembly.GetType( "Physics.FMovementProfile" );
			Assert.NotNull( canonical );
			Assert.Same( legacy, canonical );
		}

		[Fact]
		public void ProfileDefaultsAndFieldNamesStay()
		{
			MovementProfile profile = MovementProfile.Default;
			Assert.Equal( 20f, profile.GroundAcceleration );
			Assert.Equal( 7f, profile.MaxSpeed );
			Assert.Equal( 12f, profile.GroundFriction );
			Assert.Equal( 8f, profile.AirAcceleration );
			Assert.Equal( 5f, profile.AirMaxSpeed );
			Assert.Equal( 3f, profile.AirControl );
			Assert.Equal( 1.8f, profile.JumpHeight );
			Assert.Equal( 0.15f, profile.JumpBufferTime );
			Assert.Equal( 0.12f, profile.CoyoteTime );
		}
	}
}
