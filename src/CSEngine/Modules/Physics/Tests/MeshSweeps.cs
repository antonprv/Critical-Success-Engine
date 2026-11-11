// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Numerics;
using CSPhysics;
using CSPhysics.Collidables;
using CSPhysics.CollisionDetection.SweepTasks;
using CSPhysics.Utilities.Memory;
using Xunit;

namespace Physics.Tests
{
	public class MeshSweeps
	{
		[Theory]
		[InlineData( 50f, 0.395f )]
		[InlineData( 100f, 0.2f )]
		public void CompoundChildSearchReachesMeshWithinAShortenedTimeInterval( float speed, float maximumT )
		{
			using PhysicsWorld world = new PhysicsWorld( new PhysicsWorldSettings( Vector3.Zero ) );
			ShapeHandle sphere = world.AddSphereShape( 0.25f );
			Vector3[] vertices = [ new( 20, 5, -10 ), new( 40, 5, -10 ), new( 40, 5, 10 ) ];
			ShapeHandle meshHandle = world.AddTriangleMeshShape( vertices, Vector3.One );
			var shapes = world.Simulation.Shapes;
			ref Mesh mesh = ref shapes.GetShape<Mesh>( new TypedIndex { Packed = meshHandle.Packed }.Index );
			BufferPool pool = new BufferPool();
			pool.Take<CompoundChild>( 1, out var children );
			children[ 0 ] = new CompoundChild( RigidPose.Identity, new TypedIndex { Packed = sphere.Packed } );
			Compound compound = new Compound( children );
			try
			{
				CompoundPairSweepOverlapFinder<Compound, Mesh>.FindOverlaps(
					ref compound, Quaternion.Identity, new BodyVelocity { Linear = new Vector3( 0, -speed, 0 ) },
					ref mesh, new Vector3( -27, -20, 3 ), Quaternion.Identity, default, maximumT,
					shapes, pool, out var overlaps );
				try
				{
					Assert.True( overlaps.GetOverlapsForChild( 0 ).Count > 0 );
				}
				finally
				{
					overlaps.Dispose( pool );
				}
			}
			finally
			{
				pool.Return( ref children );
				pool.Clear();
			}
		}

		[Theory]
		[InlineData( 50f )]
		[InlineData( 100f )]
		public void SphereSweepKeepsTheClosestMeshWhenOtherBranchesContainTheGround( float length )
		{
			const uint all = uint.MaxValue;
			using PhysicsWorld world = new PhysicsWorld( new PhysicsWorldSettings( Vector3.Zero ) );
			world.AddStatic( PhysicsTransform.FromPosition( new Vector3( 0, -1, 0 ) ),
				world.AddBoxShape( new Vector3( 400, 2, 400 ) ), all, all, 1 );
			Vector3[] vertices =
			[
				new( 20, 5, -10 ), new( 40, 5, -10 ), new( 40, 5, 10 ),
				new( 20, 5, -10 ), new( 40, 5, 10 ), new( 20, 5, 10 ),
				new( 20, 5, -10 ), new( 40, 5, 10 ), new( 40, 5, -10 ),
				new( 20, 5, -10 ), new( 20, 5, 10 ), new( 40, 5, 10 ),
			];
			world.AddStatic( PhysicsTransform.FromPosition( Vector3.Zero ),
				world.AddTriangleMeshShape( vertices, Vector3.One ), all, all, 2 );
			ShapeHandle box = world.AddBoxShape( Vector3.One );
			for ( int i = 0; i < 30; i++ )
			{
				world.AddStatic( PhysicsTransform.FromPosition( new Vector3( -100 + i * 10, 20 + i % 3, 20 ) ),
					box, all, all, 100 + i );
			}
			world.Step( 1 / 60f );
			ShapeCastResult hit = world.SweepSphereCast( new Vector3( 27, 20, -3 ),
				-Vector3.UnitY, length, 0.25f, all, all );
			Assert.True( hit.Hit );
			Assert.Equal( 2, hit.HitOwnerId );
			Assert.InRange( hit.Distance, 14.73f, 14.77f );
		}
	}
}
