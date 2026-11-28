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
		[InlineData( "CSPhysicsCharacterMover" )]
		[InlineData( "FPhysicsCollisionPlane" )]
		[InlineData( "FPhysicsContactPairKey" )]
		public void IntegrationUsesCanonicalImplementationNames( string name )
		{
			Type? type = typeof( PhysicsWorld ).Assembly.GetTypes()
				.SingleOrDefault( candidate => candidate.Name == name );
			Assert.NotNull( type );
			Assert.False( type.IsVisible );
		}
	}
}
