// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Numerics;
using Xunit;

#pragma warning disable CS0618 // The test is the legacy construction name.

namespace Physics.Tests
{
	public class MovementMotorNaming
	{
		private sealed class OrderTrait : IMovementTrait
		{
			public string Log = "";

			public void PreProcess( ref MovementContext context )
			{
				Log += "pre";
			}

			public void Process( ref MovementContext context, ref Vector3 velocity, float delta )
			{
				Log += "process";
				velocity.X += 1;
			}

			public void PostProcess( ref MovementContext context )
			{
				Log += "post";
			}
		}

		[Fact]
		public void LegacyNameBuildsTheCanonicalMotor()
		{
			Type legacy = typeof( MovementMotor );
			Type? canonical = legacy.Assembly.GetType( "Physics.CSMovementMotor" );
			Assert.NotNull( canonical );
			Assert.True( canonical!.IsAssignableFrom( legacy ) );
			MovementMotor motor = new MovementMotor( Array.Empty<IMovementTrait>() );
			Assert.IsAssignableFrom( canonical, motor );
		}

		[Fact]
		public void MotorRunsPreProcessThenProcessThenPostProcess()
		{
			OrderTrait trait = new OrderTrait();
			MovementMotor motor = new MovementMotor( new IMovementTrait[] { trait } );
			MovementContext context = default;
			motor.Simulate( 0.1f, ref context );
			Assert.Equal( "preprocesspost", trait.Log );
			Assert.Equal( 1f, motor.Velocity.X );
			Assert.Equal( 0.1f, context.Delta );
		}
	}
}
