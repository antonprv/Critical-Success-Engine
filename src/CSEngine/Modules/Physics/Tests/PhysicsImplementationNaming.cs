// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using Xunit;

namespace Physics.Tests
{
	public class PhysicsImplementationNaming
	{
		[Theory]
		[InlineData( "CSCharacterControllers" )]
		[InlineData( "CSPhysicsSurfacePushOut" )]
		[InlineData( "CSPhysicsContactPairSink" )]
		[InlineData( "CSPhysicsCollidableView" )]
		[InlineData( "CSPhysicsContactEvents" )]
		[InlineData( "CSPhysicsKinematicTargets" )]
		[InlineData( "CSPhysicsDrivenBodyTargets" )]
		[InlineData( "CSCharacterControllerState" )]
		[InlineData( "CSPhysicsSimulationTypes" )]
		[InlineData( "CSPhysicsCharacterMover" )]
		[InlineData( "FPhysicsCollisionPlane" )]
		[InlineData( "FPhysicsContactPairKey" )]
		[InlineData( "FPhysicsSweepHitHandler" )]
		[InlineData( "FPhysicsCollidableUserData" )]
		[InlineData( "FPhysicsPoseIntegratorCallbacks" )]
		[InlineData( "FPhysicsNarrowPhaseCallbacks" )]
		[InlineData( "CSPhysicsContinuousCallbacks" )]
		[InlineData( "CSPhysicsSensorCallbacks" )]
		public void IntegrationUsesCanonicalImplementationNames( string name )
		{
			Type? type = typeof( PhysicsWorld ).Assembly.GetTypes()
				.SingleOrDefault( candidate => candidate.Name == name );
			Assert.NotNull( type );
			Assert.False( type.IsVisible );
		}
	}
}
