// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Numerics;
using Xunit;

#pragma warning disable CS0618 // The test is the legacy construction name.

namespace Physics.Tests
{
	public class GravityTraitNaming
	{
		[Fact]
		public void LegacyGravityTraitBuildsTheCanonicalTrait()
		{
			Type legacy = typeof( GravityTrait );
			Type? canonical = legacy.Assembly.GetType( "Physics.CSGravityTrait" );
			Assert.NotNull( canonical );
			Assert.True( canonical!.IsAssignableFrom( legacy ) );
			GravityTrait trait = new GravityTrait();
			Assert.IsAssignableFrom( canonical, trait );
		}

		[Fact]
		public void GravityPullsInTheAirAndCancelsDownwardSpeedOnTheFloor()
		{
			GravityTrait trait = new GravityTrait();
			FMovementContext air = new FMovementContext
			{
				IsOnFloor = false,
				Gravity = new Vector3( 0, 0, -20 ),
				ZUp = true,
			};
			Vector3 velocity = new Vector3( 1, 2, 3 );
			trait.Process( ref air, ref velocity, 0.5f );
			Assert.Equal( new Vector3( 1, 2, -7 ), velocity );

			FMovementContext floor = new FMovementContext
			{
				IsOnFloor = true,
				Gravity = new Vector3( 0, 0, -20 ),
				ZUp = true,
			};
			Vector3 grounded = new Vector3( 4, 5, -6 );
			trait.Process( ref floor, ref grounded, 0.5f );
			Assert.Equal( new Vector3( 4, 5, 0 ), grounded );

			Vector3 rising = new Vector3( 4, 5, 6 );
			trait.Process( ref floor, ref rising, 0.5f );
			Assert.Equal( new Vector3( 4, 5, 6 ), rising );
		}
	}
}
