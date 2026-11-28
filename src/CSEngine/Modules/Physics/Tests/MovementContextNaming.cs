// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Numerics;
using Xunit;

namespace Physics.Tests
{
	public class MovementContextNaming
	{
		[Fact]
		public void LegacyContextNameIsTheCanonicalStruct()
		{
			Type legacy = typeof( MovementContext );
			Type? canonical = legacy.Assembly.GetType( "Physics.FMovementContext" );
			Assert.NotNull( canonical );
			Assert.Same( legacy, canonical );
		}

		[Fact]
		public void ContextUpFollowsZUpAndFieldsStay()
		{
			MovementContext context = new MovementContext
			{
				WishDirection = new Vector3( 1, 0, 0 ),
				JumpRequested = true,
				IsOnFloor = true,
				Gravity = new Vector3( 0, 0, -20 ),
				ZUp = true,
				Profile = MovementProfile.Default,
			};
			Assert.Equal( Vector3.UnitZ, context.Up );
			context.ZUp = false;
			Assert.Equal( Vector3.UnitY, context.Up );
			Assert.Equal( new Vector3( 1, 0, 0 ), context.WishDirection );
			Assert.True( context.JumpRequested );
			Assert.False( context.JumpConsumed );
			Assert.True( context.IsOnFloor );
			Assert.Equal( new Vector3( 0, 0, -20 ), context.Gravity );
			Assert.Equal( 20f, context.Profile.GroundAcceleration );
		}
	}
}
