// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Numerics;
using Xunit;

namespace Physics.Tests
{
	public class CapacityGrowth
	{
		private const int Count = 20_000;
		private const uint All = uint.MaxValue;

		private static Vector3 PositionInternal( int index ) => new Vector3( index % 512 * 2, 0, index / 512 * 2 );

		[Fact]
		public void StaticSpheresSurviveSeveralCapacityExpansions()
		{
			using PhysicsWorld world = new PhysicsWorld( new PhysicsWorldSettings( Vector3.Zero ) );
			ShapeHandle sphere = world.AddSphereShape( 0.3f );
			for ( int i = 0; i < Count; i++ )
			{
				world.AddStatic( PhysicsTransform.FromPosition( PositionInternal( i ) ), sphere, All, All, i + 1 );
			}
			for ( int step = 0; step < 3; step++ )
			{
				world.Step( 1 / 60f );
			}
			foreach ( int index in new[] { 0, 4095, 8192, Count - 1 } )
			{
				ShapeCastResult hit = world.SweepSphereCast( PositionInternal( index ) + Vector3.UnitY * 3,
					-Vector3.UnitY, 5, 0.1f, All, All );
				Assert.True( hit.Hit );
				Assert.Equal( index + 1, hit.HitOwnerId );
			}
		}

		[Fact]
		public void DynamicSpheresSurviveSeveralCapacityExpansions()
		{
			using PhysicsWorld world = new PhysicsWorld( new PhysicsWorldSettings( Vector3.Zero ) );
			ShapeHandle sphere = world.AddSphereShape( 0.3f );
			BodyHandle[] handles = new BodyHandle[ Count ];
			for ( int i = 0; i < Count; i++ )
			{
				handles[ i ] = world.AddDynamicBody( PhysicsTransform.FromPosition( PositionInternal( i ) ), sphere, 1, All, All, i + 1 );
			}
			for ( int step = 0; step < 3; step++ )
			{
				world.Step( 1 / 60f );
			}
			foreach ( int index in new[] { 0, 4095, 8192, Count - 1 } )
			{
				Assert.True( world.BodyExists( handles[ index ] ) );
				Assert.Equal( PositionInternal( index ), world.GetBodyPose( handles[ index ] ).Position );
				ShapeCastResult hit = world.SweepSphereCast( PositionInternal( index ) + Vector3.UnitY * 3,
					-Vector3.UnitY, 5, 0.1f, All, All );
				Assert.True( hit.Hit );
				Assert.Equal( index + 1, hit.HitOwnerId );
			}
		}
	}
}
