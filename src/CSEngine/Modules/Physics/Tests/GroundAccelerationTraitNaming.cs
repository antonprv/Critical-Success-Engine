// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Numerics;
using Xunit;

#pragma warning disable CS0618 // The test is the legacy construction name.

namespace Physics.Tests
{
	public class GroundAccelerationTraitNaming
	{
		private static FMovementContext Context( Vector3 wish, bool onFloor )
		{
			return new FMovementContext
			{
				IsOnFloor = onFloor,
				WishDirection = wish,
				ZUp = true,
				Profile = new FMovementProfile
				{
					MaxSpeed = 7,
					GroundAcceleration = 10,
				},
			};
		}

		[Fact]
		public void LegacyGroundAccelerationTraitBuildsTheCanonicalTrait()
		{
			Type legacy = typeof( GroundAccelerationTrait );
			Type? canonical = legacy.Assembly.GetType( "Physics.CSGroundAccelerationTrait" );
			Assert.NotNull( canonical );
			Assert.True( canonical!.IsAssignableFrom( legacy ) );
			GroundAccelerationTrait trait = new GroundAccelerationTrait();
			Assert.IsAssignableFrom( canonical, trait );
		}

		[Fact]
		public void GroundAccelerationStaysOnTheFloorWithInput()
		{
			GroundAccelerationTrait trait = new GroundAccelerationTrait();
			FMovementContext floor = Context( new Vector3( 1, 0, 0 ), true );
			Vector3 velocity = new Vector3( 0, 0, 4 );
			trait.Process( ref floor, ref velocity, 0.1f );
			Assert.Equal( new Vector3( 1, 0, 4 ), velocity );
			Assert.Equal( 10f, floor.Profile.GroundAcceleration );

			Vector3 settled = new Vector3( 7, 0, 2 );
			trait.Process( ref floor, ref settled, 0.1f );
			Assert.Equal( new Vector3( 7, 0, 2 ), settled );

			FMovementContext air = Context( new Vector3( 1, 0, 0 ), false );
			Vector3 flying = new Vector3( 0, 0, 4 );
			trait.Process( ref air, ref flying, 0.1f );
			Assert.Equal( new Vector3( 0, 0, 4 ), flying );

			FMovementContext idle = Context( Vector3.Zero, true );
			Vector3 stopped = new Vector3( 3, 0, 1 );
			trait.Process( ref idle, ref stopped, 0.1f );
			Assert.Equal( new Vector3( 3, 0, 1 ), stopped );
		}
	}
}