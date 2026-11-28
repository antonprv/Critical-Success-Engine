// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Numerics;
using Xunit;

#pragma warning disable CS0618 // The test is the legacy construction name.

namespace Physics.Tests
{
	public class JumpTraitNaming
	{
		private static FMovementContext Step( bool onFloor, bool jump, float delta )
		{
			return new FMovementContext
			{
				IsOnFloor = onFloor,
				JumpRequested = jump,
				Delta = delta,
				ZUp = true,
				Gravity = new Vector3( 0, 0, -10 ),
				Profile = new FMovementProfile
				{
					JumpHeight = 0.05f,
					JumpBufferTime = 0.3f,
					CoyoteTime = 0.2f,
				},
			};
		}

		private static void Run( JumpTrait trait, ref FMovementContext context, ref Vector3 velocity )
		{
			trait.PreProcess( ref context );
			trait.Process( ref context, ref velocity, context.Delta );
		}

		[Fact]
		public void LegacyJumpTraitBuildsTheCanonicalTrait()
		{
			Type legacy = typeof( JumpTrait );
			Type? canonical = legacy.Assembly.GetType( "Physics.CSJumpTrait" );
			Assert.NotNull( canonical );
			Assert.True( canonical!.IsAssignableFrom( legacy ) );
			JumpTrait trait = new JumpTrait();
			Assert.IsAssignableFrom( canonical, trait );
		}

		[Fact]
		public void JumpBufferAndCoyoteTimeStay()
		{
			const float dt = 0.1f;
			JumpTrait trait = new JumpTrait();
			FMovementContext grounded = Step( true, true, dt );
			Vector3 velocity = new Vector3( 4, 5, -2 );
			Run( trait, ref grounded, ref velocity );
			Assert.Equal( new Vector3( 4, 5, 1 ), velocity );
			Assert.True( grounded.JumpConsumed );

			JumpTrait idle = new JumpTrait();
			FMovementContext standing = Step( true, false, dt );
			Vector3 still = new Vector3( 1, 0, 0 );
			Run( idle, ref standing, ref still );
			Assert.Equal( new Vector3( 1, 0, 0 ), still );
			Assert.False( standing.JumpConsumed );

			JumpTrait coyote = new JumpTrait();
			FMovementContext armed = Step( true, false, dt );
			Vector3 coast = new Vector3( 2, 0, 0 );
			Run( coyote, ref armed, ref coast );
			FMovementContext ledge = Step( false, true, dt );
			Run( coyote, ref ledge, ref coast );
			Assert.Equal( new Vector3( 2, 0, 1 ), coast );
			Assert.True( ledge.JumpConsumed );

			JumpTrait late = new JumpTrait();
			FMovementContext planted = Step( true, false, dt );
			Vector3 missed = Vector3.Zero;
			Run( late, ref planted, ref missed );
			FMovementContext falling = Step( false, false, dt );
			Run( late, ref falling, ref missed );
			Run( late, ref falling, ref missed );
			FMovementContext tooLate = Step( false, true, dt );
			Run( late, ref tooLate, ref missed );
			Assert.Equal( Vector3.Zero, missed );
			Assert.False( tooLate.JumpConsumed );

			JumpTrait buffered = new JumpTrait();
			FMovementContext early = Step( false, true, dt );
			Vector3 approach = new Vector3( 3, 0, -1 );
			Run( buffered, ref early, ref approach );
			Assert.False( early.JumpConsumed );
			FMovementContext landing = Step( true, false, dt );
			Run( buffered, ref landing, ref approach );
			Assert.Equal( new Vector3( 3, 0, 1 ), approach );
			Assert.True( landing.JumpConsumed );
		}
	}
}
