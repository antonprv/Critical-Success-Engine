// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The character mover after Box3D (box3d/src/mover.c b3SolvePlanes and b3ClipVector, b3World_CollideMover, and the
// SolveMove loop, pogo spring and pushing of samples/mover.cpp; MIT, © 2025-2026 Erin Catto): rewritten in C# on our
// Bepu fork - the collision planes come from its collision batcher, the cast from its sweep.

using CSPhysics;
using CSPhysics.Collidables;
using CSPhysics.CollisionDetection;
using CSPhysics.Utilities;
using CSPhysics.Utilities.Memory;

using FastMath;

using System;
using System.Collections.Generic;
using System.Numerics;
using CoreBodyHandle = Physics.BodyHandle;

namespace Physics.Internal
{
	/// <summary>
	/// A plane the mover touches: <c>dot(Normal, delta) - Offset</c> is how far the mover is from it after moving by
	/// delta (negative: inside). The solver pushes along the normal, at most <see cref="PushLimit"/>.
	/// </summary>
	internal struct FPhysicsCollisionPlane
	{
		public Vector3 Normal;
		public float Offset;
		public float PushLimit;
		public float Push;
		public bool ClipVelocity;
		public Vector3 Point;
		public CollidableReference Other;
	}

	/// <summary>
	/// Box3D's mover: instead of "sweep, hit, clip, sweep again" it gathers every plane the capsule touches, solves the
	/// position against all of them at once (pushing out of what it is inside, sliding along the rest), then casts the
	/// solved move to stop at anything new. Corners and seams resolve together, so it neither sticks in creases nor
	/// jitters on mesh seams.
	/// </summary>
	internal sealed class CSPhysicsCharacterMover
	{
		/// <summary>Box3D's linear slop: planes closer than this count as touching, it keeps the mover off them.</summary>
		public const float Slop = 0.005f;

		/// <summary>How far around the capsule planes are gathered (contacts the move may reach in a step).</summary>
		public const float Margin = 0.1f;

		private readonly Simulation _simulation;
		private readonly FPhysicsNarrowPhaseCallbacks _callbacks;
		private readonly BufferPool _pool;
		private readonly List<CollidableReference> _found = new List<CollidableReference>();
		private FPhysicsCollisionPlane[] _planes = new FPhysicsCollisionPlane[ 16 ];

		public int PlaneCount { get; private set; }

		public Span<FPhysicsCollisionPlane> Planes => _planes.AsSpan( 0, PlaneCount );

		public CSPhysicsCharacterMover( Simulation simulation, FPhysicsNarrowPhaseCallbacks callbacks, BufferPool pool )
		{
			_simulation = simulation;
			_callbacks = callbacks;
			_pool = pool;
		}

		/// <summary>b3SolvePlanes: the move closest to <paramref name="targetDelta"/> that stays out of every plane.</summary>
		public static Vector3 SolvePlanes( Vector3 targetDelta, Span<FPhysicsCollisionPlane> planes, out int iterations )
		{
			for ( int i = 0; i < planes.Length; i++ )
			{
				planes[ i ].Push = 0;
			}
			Vector3 delta = targetDelta;
			for ( iterations = 0; iterations < 20; iterations++ )
			{
				float totalPush = 0;
				for ( int i = 0; i < planes.Length; i++ )
				{
					ref FPhysicsCollisionPlane plane = ref planes[ i ];
					// the slop keeps it a hair off the plane: no jitter between touching and not
					float separation = Vector3.Dot( plane.Normal, delta ) - plane.Offset + Slop;
					float accumulated = plane.Push;
					plane.Push = FMath.Clamp( plane.Push - separation, 0, plane.PushLimit );
					float push = plane.Push - accumulated;
					delta += push * plane.Normal;
					totalPush += MathF.Abs( push );
				}
				if ( totalPush < Slop )
				{
					break;
				}
			}
			return delta;
		}

		/// <summary>b3ClipVector: removes from <paramref name="vector"/> what runs into the planes that pushed.</summary>
		public static Vector3 ClipVector( Vector3 vector, ReadOnlySpan<FPhysicsCollisionPlane> planes )
		{
			Vector3 v = vector;
			foreach ( FPhysicsCollisionPlane plane in planes )
			{
				if ( plane.Push == 0 || !plane.ClipVelocity )
				{
					continue;
				}
				v -= FMath.Min( 0, Vector3.Dot( v, plane.Normal ) ) * plane.Normal;
			}
			return v;
		}

		/// <summary>
		/// b3World_CollideMover: the planes of everything the capsule at <paramref name="position"/> touches or is within
		/// <see cref="Margin"/> of, that it collides with by its layers (not triggers, not itself).
		/// </summary>
		public unsafe void CollidePlanes( Capsule capsule, Vector3 position, Quaternion orientation, uint layer, uint mask, CoreBodyHandle? self )
		{
			PlaneCount = 0;
			capsule.ComputeBounds( orientation, out Vector3 min, out Vector3 max );
			_found.Clear();
			Collector collector = new Collector { Found = _found };
			_simulation.BroadPhase.GetOverlaps( position + min - new Vector3( Margin ), position + max + new Vector3( Margin ), _pool, ref collector );
			if ( _found.Count == 0 )
			{
				return;
			}

			FPhysicsCollidableUserData me = new FPhysicsCollidableUserData { Layer = layer, Mask = mask };
			PlaneCollector planes = new PlaneCollector { Mover = this, Found = _found, Origin = position };
			CollisionBatcher<PlaneCollector> batcher = new CollisionBatcher<PlaneCollector>( _pool, _simulation.Shapes,
				_simulation.NarrowPhase.CollisionTaskRegistry, 0, planes );
			for ( int i = 0; i < _found.Count; i++ )
			{
				CollidableReference other = _found[ i ];
				if ( self.HasValue && other.Mobility != CollidableMobility.Static && other.BodyHandle.Value == self.Value.Value )
				{
					continue;
				}
				FPhysicsCollidableUserData data = _callbacks.GetData( other );
				if ( data.Kind == PhysicsObjectKind.Trigger || !me.CanInteractWith( data ) )
				{
					continue;
				}
				_simulation.GetPoseAndShape( other, out RigidPose* otherPose, out TypedIndex otherShape );
				_simulation.Shapes[ otherShape.Type ].GetShapeData( otherShape.Index, out void* otherData, out int otherSize );
				batcher.Add( Capsule.TypeId, otherShape.Type, sizeof( Capsule ), otherSize, &capsule, otherData,
					otherPose->Position - position, orientation, otherPose->Orientation, Margin, i );
			}
			batcher.Flush();
		}

		/// <summary>
		/// b3World_CastMover: how much of <paramref name="delta"/> the capsule can move before it runs into something.
		/// What it already touches or moves away from does not stop it (the planes took care of those), so the cast is a
		/// hair thinner than the capsule.
		/// </summary>
		public float Cast( Capsule capsule, Vector3 position, Quaternion orientation, Vector3 delta, uint layer, uint mask, CoreBodyHandle? self )
		{
			if ( delta.LengthSquared() < 1e-12f )
			{
				return 1;
			}
			Capsule thin = new Capsule( FMath.Max( capsule.Radius - Slop, capsule.Radius * 0.5f ), capsule.Length );
			CastHandler handler = new CastHandler( _callbacks, layer, mask, self, delta );
			_simulation.Sweep( thin, new RigidPose( position, orientation ), new BodyVelocity { Linear = delta }, 1, _pool, ref handler );
			return handler.T;
		}

		/// <summary>
		/// Pushes the dynamic bodies among the planes the move pushed on (samples/mover.cpp): an impulse that stops them
		/// closing on the mover, as if it had infinite mass. They are woken.
		/// </summary>
		public void PushBodies( Vector3 moverVelocity )
		{
			for ( int i = 0; i < PlaneCount; i++ )
			{
				ref FPhysicsCollisionPlane plane = ref _planes[ i ];
				if ( plane.Other.Mobility != CollidableMobility.Dynamic || !_simulation.Bodies.BodyExists( plane.Other.BodyHandle ) )
				{
					continue;
				}
				BodyReference body = _simulation.Bodies[ plane.Other.BodyHandle ];
				Vector3 normal = -plane.Normal;
				Vector3 r = plane.Point - body.Pose.Position;
				Symmetric3x3 inverseInertia;
				PoseIntegration.RotateInverseInertia( body.LocalInertia.InverseInertiaTensor, body.Pose.Orientation, out inverseInertia );
				Vector3 rn = Vector3.Cross( r, normal );
				Symmetric3x3.TransformWithoutOverlap( rn, inverseInertia, out Vector3 angular );
				float k = body.LocalInertia.InverseMass + Vector3.Dot( rn, angular );
				if ( k <= 0 )
				{
					continue;
				}
				Vector3 relative = body.Velocity.Linear + Vector3.Cross( body.Velocity.Angular, r ) - moverVelocity;
				float impulse = FMath.Max( -Vector3.Dot( relative, normal ) / k, 0 );
				if ( impulse > 0 )
				{
					body.Awake = true;
					body.ApplyImpulse( impulse * normal, r );
				}
			}
		}

		private void AddPlane( Vector3 normal, float depth, Vector3 point, CollidableReference other )
		{
			// a few contacts of one manifold lie on one plane: keep the deepest
			for ( int i = 0; i < PlaneCount; i++ )
			{
				ref FPhysicsCollisionPlane existing = ref _planes[ i ];
				if ( existing.Other.Packed == other.Packed && Vector3.Dot( existing.Normal, normal ) > 0.999f )
				{
					if ( depth > existing.Offset )
					{
						existing.Offset = depth;
						existing.Point = point;
					}
					return;
				}
			}
			if ( PlaneCount == _planes.Length )
			{
				Array.Resize( ref _planes, _planes.Length * 2 );
			}
			_planes[ PlaneCount++ ] = new FPhysicsCollisionPlane
			{
				Normal = normal,
				Offset = depth,
				PushLimit = float.MaxValue,
				ClipVelocity = true,
				Point = point,
				Other = other,
			};
		}

		/// <summary>The closest hit the move runs into: not one it starts touching, not one it moves away from.</summary>
		private struct CastHandler : ISweepHitHandler
		{
			private readonly FPhysicsNarrowPhaseCallbacks _callbacks;
			private readonly FPhysicsCollidableUserData _self;
			private readonly CoreBodyHandle? _own;
			private readonly Vector3 _delta;

			public float T;

			public CastHandler( FPhysicsNarrowPhaseCallbacks callbacks, uint layer, uint mask, CoreBodyHandle? own, Vector3 delta )
			{
				_callbacks = callbacks;
				_self = new FPhysicsCollidableUserData { Layer = layer, Mask = mask };
				_own = own;
				_delta = delta;
				T = 1;
			}

			public bool AllowTest( CollidableReference collidable )
			{
				if ( _own.HasValue && collidable.Mobility != CollidableMobility.Static && collidable.BodyHandle.Value == _own.Value.Value )
				{
					return false;
				}
				FPhysicsCollidableUserData other = _callbacks.GetData( collidable );
				return other.Kind != PhysicsObjectKind.Trigger && _self.CanInteractWith( other );
			}

			public bool AllowTest( CollidableReference collidable, int childIndex ) => true;

			public void OnHit( ref float maximumT, float t, Vector3 hitLocation, Vector3 hitNormal, CollidableReference collidable )
			{
				// the sweep's normal points from the hit towards the mover: a hit is one it moves into
				if ( t < T && Vector3.Dot( hitNormal, _delta ) < 0 )
				{
					T = t;
					maximumT = t;
				}
			}

			public void OnHitAtZeroT( ref float maximumT, CollidableReference collidable )
			{
				// touching at the start: the planes keep it out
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

		/// <summary>Turns the batcher's contact manifolds into planes (the mover is shape A: normals push it out).</summary>
		private struct PlaneCollector : ICollisionCallbacks
		{
			public CSPhysicsCharacterMover Mover;
			public List<CollidableReference> Found;
			public Vector3 Origin;

			public bool AllowCollisionTesting( int pairId, int childA, int childB ) => true;

			public void OnChildPairCompleted( int pairId, int childA, int childB, ref ConvexContactManifold manifold ) { }

			public void OnPairCompleted<TManifold>( int pairId, ref TManifold manifold ) where TManifold : unmanaged, IContactManifold<TManifold>
			{
				for ( int i = 0; i < manifold.Count; i++ )
				{
					manifold.GetContact( i, out Vector3 offset, out Vector3 normal, out float depth, out _ );
					Mover.AddPlane( normal, depth, Origin + offset, Found[ pairId ] );
				}
			}
		}
	}
}
