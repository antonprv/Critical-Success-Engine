// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.
// Continuous collision after the solver, after Box3D (box3d/src/solver.c, b3SolveContinuous and b3FinalizeBodiesTask;
// MIT, © 2026 Erin Catto): rewritten in C# for CSPhysics.

using CSPhysics.Collidables;
using CSPhysics.CollisionDetection;
using CSPhysics.Utilities;
using CSPhysics.Utilities.Memory;

using FastMath;

using System;
using System.Collections.Generic;
using System.Numerics;

namespace CSPhysics
{
	/// <summary>Decides which collidables a fast body's sweep may stop at (sensors never do: they are told it crossed them).</summary>
	public interface IContinuousCallbacks
	{
		/// <summary>Whether <paramref name="fast"/> may be stopped by <paramref name="other"/> (layers, same owner...).</summary>
		bool AllowStop( CollidableReference fast, CollidableReference other );
	}

	/// <summary>
	/// Continuous collision as Box3D does it: not a sweep in every pair of the narrow phase (Bepu's
	/// <see cref="ContinuousDetectionMode.Continuous"/> - costly, so it was off and bodies tunnelled), but one pass after
	/// the solver over the bodies that moved far for their size this step.
	/// <list type="bullet">
	/// <item>A dynamic body is <b>fast</b> when its motion over the step (the travel of its centre plus the arc of its
	/// farthest point) is more than <see cref="SafetyFactor"/> times its smallest extent - only then could it have passed
	/// through something. Slow bodies cost nothing more than that check, so every dynamic body is protected.</item>
	/// <item>A fast body sweeps from where it started the step to where the solver put it against <b>statics</b> (only
	/// the static tree is queried); a
	/// <see cref="IsBullet">bullet</see> also against kinematic and dynamic bodies. At the first impact it is moved back
	/// to the time of impact (the rest of the step is lost, as in Box3D); its velocity is kept, so the next step's
	/// contacts stop it.</item>
	/// <item>Sensors it crosses before the impact are reported to <see cref="Simulation.Sensors"/>, so a body that flies
	/// through a sensor in one step still enters it.</item>
	/// </list>
	/// </summary>
	public sealed class ContinuousCollision
	{
		private readonly Simulation _simulation;
		private readonly HashSet<int> _bullets = new HashSet<int>();
		private readonly List<CollidableReference> _found = new List<CollidableReference>();
		/// <summary>A shape's smallest half extent and bounding radius, by its packed index (shapes do not change size).</summary>
		private readonly Dictionary<uint, (float MinExtent, float Radius)> _extents = new Dictionary<uint, (float, float)>();
		private Buffer<RigidPose> _starts;
		private int _startCount;

		/// <summary>Off: bodies move as the solver puts them (Box3D's enableContinuous).</summary>
		public bool Enabled = true;

		/// <summary>A body is fast when it moves more than this times its smallest extent in a step (Box3D's default 0.5).</summary>
		public float SafetyFactor = 0.5f;

		/// <summary>
		/// An impact closer than this (metres along the path) is a contact the body already has - the floor it slides on,
		/// the wall it is pressed to: the solver's contacts deal with it, the sweep does not stop the body (Box3D's linear
		/// slop: its time of impact ignores what touches at the start).
		/// </summary>
		public float Slop = 0.01f;

		/// <summary>
		/// An impact the body would end the step less than this times its smallest extent past (along the surface's
		/// normal) does not stop it: its centre stays well out, and the solver's contacts push it back (Box3D's core
		/// fraction). Without it a ball skimming the floor fast was held back a step at every little landing, and what
		/// pushed it caught up with it and flung it.
		/// </summary>
		public float CoreFraction = 0.25f;

		/// <summary>What a sweep may stop at. None: anything that is not a sensor stops it.</summary>
		public IContinuousCallbacks Callbacks;

		/// <summary>Fast bodies this step (for diagnostics and tests).</summary>
		public int FastBodyCount { get; private set; }

		/// <summary>Bodies moved back to a time of impact this step.</summary>
		public int ImpactCount { get; private set; }

		internal ContinuousCollision( Simulation simulation )
		{
			_simulation = simulation;
		}

		/// <summary>A bullet also sweeps against kinematic and dynamic bodies, not only statics (Box3D's isBullet).</summary>
		public void SetBullet( BodyHandle body, bool isBullet )
		{
			if ( isBullet )
			{
				_bullets.Add( body.Value );
			}
			else
			{
				_bullets.Remove( body.Value );
			}
		}

		public bool IsBullet( BodyHandle body ) => _bullets.Contains( body.Value );

		/// <summary>Before the solver: where every awake body starts the step.</summary>
		public void Capture()
		{
			ref BodySet active = ref _simulation.Bodies.ActiveSet;
			_startCount = 0;
			if ( !Enabled || active.Count == 0 )
			{
				return;
			}
			if ( !_starts.Allocated || _starts.Length < active.Count )
			{
				if ( _starts.Allocated )
				{
					_simulation.BufferPool.Return( ref _starts );
				}
				_simulation.BufferPool.TakeAtLeast( active.Count, out _starts );
			}
			for ( int i = 0; i < active.Count; i++ )
			{
				_starts[ i ] = active.DynamicsState[ i ].Motion.Pose;
			}
			_startCount = active.Count;
		}

		/// <summary>After the solver: the fast bodies sweep their step, and stop at the first impact.</summary>
		public unsafe void Resolve()
		{
			FastBodyCount = 0;
			ImpactCount = 0;
			ref BodySet active = ref _simulation.Bodies.ActiveSet;
			int count = Math.Min( _startCount, active.Count );
			for ( int i = 0; i < count; i++ )
			{
				ref BodyDynamics dynamics = ref active.DynamicsState[ i ];
				if ( Bodies.IsKinematic( dynamics.Inertia.Local ) )
				{
					continue;
				}
				TypedIndex shape = active.Collidables[ i ].Shape;
				if ( !shape.Exists )
				{
					continue;
				}
				RigidPose start = _starts[ i ];
				RigidPose end = dynamics.Motion.Pose;
				(float minExtent, float radius) = Extents( shape );
				Quaternion turn = Quaternion.Concatenate( Quaternion.Conjugate( start.Orientation ), end.Orientation );
				// the chord of the turn: 2 |sin(angle / 2)| per unit of radius
				float chord = 2 * new Vector3( turn.X, turn.Y, turn.Z ).Length();
				float motion = Vector3.Distance( start.Position, end.Position ) + chord * radius;
				if ( motion <= SafetyFactor * minExtent )
				{
					continue;
				}
				FastBodyCount++;
				BodyHandle handle = active.IndexToHandle[ i ];
				CollidableReference self = new CollidableReference( CollidableMobility.Dynamic, handle );
				if ( Sweep( self, shape, start, end, minExtent, _bullets.Contains( handle.Value ), out float t ) )
				{
					dynamics.Motion.Pose.Position = Vector3.Lerp( start.Position, end.Position, t );
					dynamics.Motion.Pose.Orientation = Quaternion.Normalize( Quaternion.Lerp( start.Orientation, end.Orientation, t ) );
					ImpactCount++;
				}
			}
		}

		/// <summary>The first impact of a shape moving from <paramref name="start"/> to <paramref name="end"/>, in 0..1.</summary>
		private unsafe bool Sweep( CollidableReference self, TypedIndex shape, in RigidPose start, in RigidPose end, float minExtent, bool bullet, out float firstImpact )
		{
			_simulation.Shapes.UpdateBounds( start, shape, out BoundingBox from );
			_simulation.Shapes.UpdateBounds( end, shape, out BoundingBox to );
			_found.Clear();
			Collector collector = new Collector { Found = _found };
			Vector3 min = Vector3.Min( from.Min, to.Min );
			Vector3 max = Vector3.Max( from.Max, to.Max );
			if ( bullet )
			{
				_simulation.BroadPhase.GetOverlaps( min, max, _simulation.BufferPool, ref collector );
			}
			else
			{
				// not a bullet: only statics stop it (and static sensors see it cross) - the bodies around it are not walked
				_simulation.BroadPhase.GetStaticOverlaps( min, max, _simulation.BufferPool, ref collector );
			}

			Vector3 travel = end.Position - start.Position;
			Quaternion delta = Quaternion.Concatenate( Quaternion.Conjugate( start.Orientation ), end.Orientation );
			BodyVelocity velocity = new BodyVelocity { Linear = travel, Angular = LogVectorInternal( delta ) * 2 };
			Vector3 size = from.Max - from.Min;
			float sizeEstimate = FMath.Max( 1e-3f, 0.25f * FMath.Min( size.X, FMath.Min( size.Y, size.Z ) ) );
			float travelLength = travel.Length();
			float inverseLength = 1f / FMath.Max( travelLength, 1e-6f );
			float minimumProgression = 0.1f * sizeEstimate * inverseLength;
			float convergence = 1e-5f * sizeEstimate * inverseLength;

			SweepTaskRegistry tasks = _simulation.NarrowPhase.SweepTaskRegistry;
			_simulation.Shapes[ shape.Type ].GetShapeData( shape.Index, out void* data, out _ );
			firstImpact = 1;
			bool hit = false;
			int sensorStart = _sensors.Count;
			foreach ( CollidableReference other in _found )
			{
				if ( other.Packed == self.Packed )
				{
					continue;
				}
				bool sensor = _simulation.Sensors.Contains( other );
				if ( !sensor && other.Mobility != CollidableMobility.Static && !bullet )
				{
					continue;
				}
				if ( !sensor && Callbacks != null && !Callbacks.AllowStop( self, other ) )
				{
					continue;
				}
				_simulation.GetPoseAndShape( other, out RigidPose* otherPose, out TypedIndex otherShape );
				SweepTask task = tasks.GetTask( shape.Type, otherShape.Type );
				if ( task == null )
				{
					continue;
				}
				_simulation.Shapes[ otherShape.Type ].GetShapeData( otherShape.Index, out void* otherData, out _ );
				AllChildren filter = default;
				bool touched = task.Sweep(
					data, shape.Type, start.Orientation, velocity,
					otherData, otherShape.Type, otherPose->Position - start.Position, otherPose->Orientation, default,
					firstImpact, minimumProgression, convergence, 25,
					ref filter, _simulation.Shapes, tasks, _simulation.BufferPool, out float t0, out _, out _, out Vector3 normal );
				if ( !touched )
				{
					continue;
				}
				if ( sensor )
				{
					_sensors.Add( (other, t0) );
				}
				// only an impact ahead (not one it already touches), against the motion (not along what it slides on)
				// and one it would end the step deep past - not one the contacts can push it back out of
				else if ( t0 * travelLength > Slop && t0 < firstImpact && Vector3.Dot( normal, travel ) < -0.05f * travelLength
					&& -( 1 - t0 ) * Vector3.Dot( normal, travel ) > CoreFraction * minExtent * normal.Length() )
				{
					// t0: the sweep's lower bound - just before the contact, never inside it
					firstImpact = t0;
					hit = true;
				}
			}
			// sensors crossed before the impact (or on the way, without one)
			for ( int s = sensorStart; s < _sensors.Count; s++ )
			{
				if ( _sensors[ s ].T <= firstImpact )
				{
					_simulation.Sensors.Crossed( _sensors[ s ].Sensor, self );
				}
			}
			_sensors.RemoveRange( sensorStart, _sensors.Count - sensorStart );
			return hit;
		}

		private readonly List<(CollidableReference Sensor, float T)> _sensors = new List<(CollidableReference, float)>();

		/// <summary>A shape's size: its local bounds' smallest half extent, and how far its points are from its centre (0 for a sphere).</summary>
		private (float MinExtent, float Radius) Extents( TypedIndex shape )
		{
			if ( !_extents.TryGetValue( shape.Packed, out (float MinExtent, float Radius) extents ) )
			{
				_simulation.Shapes.UpdateBounds( new RigidPose( Vector3.Zero, Quaternion.Identity ), shape, out BoundingBox local );
				Vector3 half = ( local.Max - local.Min ) * 0.5f;
				// a sphere turning on its centre covers nothing new: a rolling ball is fast only by its travel (with a
				// radius from the bounds' diagonal every rolling ball of a heap counted as fast)
				extents = (FMath.Min( half.X, FMath.Min( half.Y, half.Z ) ), shape.Type == Sphere.TypeId ? 0 : half.Length());
				_extents[ shape.Packed ] = extents;
			}
			return extents;
		}

		/// <summary>A shape was removed or replaced: its index may come back as another shape.</summary>
		public void ShapeChanged( TypedIndex shape ) => _extents.Remove( shape.Packed );

		/// <summary>The vector part of log(q) for a unit quaternion: axis * (angle / 2), the short way round.</summary>
		private static Vector3 LogVectorInternal( Quaternion q )
		{
			float sign = q.W < 0 ? -1 : 1;
			Vector3 v = new Vector3( q.X, q.Y, q.Z ) * sign;
			float length = v.Length();
			if ( length < 1e-9f )
			{
				return Vector3.Zero;
			}
			return v * ( FMath.FastAtan2( length, FMath.Min( 1, sign * q.W ), precise: true ) / length );
		}

		internal void Dispose( BufferPool pool )
		{
			if ( _starts.Allocated )
			{
				pool.Return( ref _starts );
			}
		}

		private struct Collector : IBreakableForEach<CollidableReference>
		{
			public List<CollidableReference> Found;

			public bool LoopBody( CollidableReference collidable )
			{
				Found.Add( collidable );
				return true;
			}
		}

		/// <summary>Every child of a compound (a mesh's triangles) may be swept against.</summary>
		private struct AllChildren : ISweepFilter
		{
			public bool AllowTest( int childA, int childB ) => true;
		}
	}
}