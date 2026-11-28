// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Numerics;
using Xunit;

#pragma warning disable CS0618 // The test is the legacy construction name.

namespace Physics.Tests
{
	public class NoFrictionTraitNaming
	{
		private static FMovementContext Context( Vector3 wish, bool onFloor )
		{
			return new FMovementContext
			{
				IsOnFloor = onFloor,
				WishDirection = wish,
				ZUp = true,
			};
		}

		[Fact]
		public void LegacyNoFrictionTraitBuildsTheCanonicalTrait()
		{
			Type legacy = typeof( NoFrictionTrait );
			Type? canonical = legacy.Assembly.GetType( "Physics.CSNoFrictionTrait" );
			Assert.NotNull( canonical );
			Assert.True( canonical!.IsAssignableFrom( legacy ) );
			NoFrictionTrait trait = new NoFrictionTrait();
			Assert.IsAssignableFrom( canonical, trait );
		}

		[Fact]
		public void PassiveDampingScalesHorizontalSpeedOnlyWhenIdleOnTheFloor()
		{
			NoFrictionTrait trait = new NoFrictionTrait();
			Assert.Equal( 0.98f, trait.PassiveDamping );
			FMovementContext floor = Context( Vector3.Zero, true );
			Vector3 velocity = new Vector3( 10, 0, 4 );
			trait.Process( ref floor, ref velocity, 0.1f );
			Assert.Equal( 9.8f, velocity.X, 3 );
			Assert.Equal( 0f, velocity.Y );
			Assert.Equal( 4f, velocity.Z );

			FMovementContext moving = Context( new Vector3( 0.02f, 0, 0 ), true );
			Vector3 pushed = new Vector3( 10, 0, 4 );
			trait.Process( ref moving, ref pushed, 0.1f );
			Assert.Equal( new Vector3( 10, 0, 4 ), pushed );

			FMovementContext air = Context( Vector3.Zero, false );
			Vector3 flying = new Vector3( 10, 0, 4 );
			trait.Process( ref air, ref flying, 0.1f );
			Assert.Equal( new Vector3( 10, 0, 4 ), flying );
		}
	}
}