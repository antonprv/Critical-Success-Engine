using CSPhysics.Collidables;
using CSPhysics.CollisionDetection.CollisionTasks;
using CSPhysics.Utilities.Memory;
using System.Numerics;
using System.Runtime.CompilerServices;

namespace CSPhysics.CollisionDetection.SweepTasks
{
	//At the moment, this is basically an unused abstraction. But, if you wanted, this allows you to use a special cased overlap finder in certain cases.
	public interface IConvexCompoundSweepOverlapFinder<TShapeA, TCompoundB> where TShapeA : struct, IConvexShape where TCompoundB : struct, IBoundsQueryableCompound
	{
		static abstract void FindOverlaps(
			ref TShapeA shapeA, Quaternion orientationA, in BodyVelocity velocityA,
			  ref TCompoundB compoundB, Vector3 offsetB, Quaternion orientationB,
			  in BodyVelocity velocityB, float maximumT,
			  Shapes shapes, BufferPool pool,
			  out ChildOverlapsCollection overlaps );
	}

	public struct ConvexCompoundSweepOverlapFinder<TShapeA, TCompoundB> : IConvexCompoundSweepOverlapFinder<TShapeA, TCompoundB>
		where TShapeA : struct, IConvexShape where TCompoundB : struct, IBoundsQueryableCompound
	{
		public static unsafe void FindOverlaps( ref TShapeA shapeA, Quaternion orientationA, in BodyVelocity velocityA,
			ref TCompoundB compoundB, Vector3 offsetB, Quaternion orientationB, in BodyVelocity velocityB, float maximumT,
			Shapes shapes, BufferPool pool, out ChildOverlapsCollection overlaps )
		{
			BoundingBoxHelpers.GetLocalBoundingBoxForSweep(
				ref shapeA, orientationA, velocityA, offsetB,
				orientationB, velocityB, maximumT,
				out var displacement, out var min, out var max );

			overlaps = default;
			// The helper already integrated motion over maximumT. Applying that
			// time again here would truncate searches after an earlier hit.
			compoundB.FindLocalOverlaps<ChildOverlapsCollection>(
				min, max, displacement, 1f,
				pool, shapes, Unsafe.AsPointer( ref overlaps ) );
		}
	}
}
