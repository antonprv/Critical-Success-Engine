// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSPhysics;

using FastMath;

using System;
using System.Collections.Generic;
using System.Numerics;


namespace Physics.Internal
{
	/// <summary>
	/// Kinematic bodies driven to targets, as Box3D's b3Body_SetTargetTransform (box3d/src/body.c): before each step the
	/// body's velocity is set so it reaches its target by the end of the step, from where it <b>is</b> - so it moves
	/// through the step (contacts see its real velocity and push what it meets) instead of jumping there, and never
	/// drifts from what drives it.
	/// <para>
	/// The game logic sends a target per physics step it handles, but its commands reach the physics out of step with it
	/// - none before one step, two before the next. So each body keeps its targets in order (a jitter buffer) and takes
	/// one a step: the motion is the one the logic meant, at the physics' pace. With none waiting the body goes on at its
	/// velocity for a few steps (a late command), then stops; too many waiting (the logic ran ahead) and the oldest are
	/// dropped, so the body never lags behind.
	/// </para>
	/// </summary>
	internal sealed class CSPhysicsKinematicTargets
	{
		/// <summary>Targets a body keeps at most; past this the oldest go.</summary>
		public const int Capacity = 3;

		/// <summary>Steps a body goes on at its velocity without a new target before it stops.</summary>
		public const int CoastSteps = 3;

		private sealed class CSPhysicsDrivenBodyTargets
		{
			public readonly RigidPose[] Targets = new RigidPose[ Capacity ];
			public int First;
			public int Count;
			public int Coasting;
		}

		private readonly Dictionary<int, CSPhysicsDrivenBodyTargets> _driven = new Dictionary<int, CSPhysicsDrivenBodyTargets>();

		/// <summary>The next pose the body should reach: queued behind the ones it has not reached yet.</summary>
		public void Add( CSPhysics.BodyHandle body, in RigidPose target )
		{
			if ( !_driven.TryGetValue( body.Value, out CSPhysicsDrivenBodyTargets? driven ) )
			{
				driven = new CSPhysicsDrivenBodyTargets();
				_driven[ body.Value ] = driven;
			}
			if ( driven.Count == Capacity )
			{
				driven.First = ( driven.First + 1 ) % Capacity;
				driven.Count--;
			}
			driven.Targets[ ( driven.First + driven.Count ) % Capacity ] = target;
			driven.Count++;
		}

		/// <summary>The body was teleported or removed: what it was heading for no longer counts.</summary>
		public void Clear( CSPhysics.BodyHandle body ) => _driven.Remove( body.Value );

		/// <summary>Before a step of <paramref name="dt"/>: each driven body's velocity towards its next target.</summary>
		public void Apply( Bodies bodies, float dt )
		{
			if ( dt <= 0 || _driven.Count == 0 )
			{
				return;
			}
			float inverseDt = 1f / dt;
			foreach ( KeyValuePair<int, CSPhysicsDrivenBodyTargets> entry in _driven )
			{
				CSPhysics.BodyHandle handle = new CSPhysics.BodyHandle( entry.Key );
				CSPhysicsDrivenBodyTargets driven = entry.Value;
				if ( !bodies.BodyExists( handle ) )
				{
					continue;
				}
				BodyReference body = bodies[ handle ];
				if ( driven.Count == 0 )
				{
					if ( driven.Coasting++ == CoastSteps )
					{
						body.Velocity = default;
					}
					continue;
				}
				RigidPose target = driven.Targets[ driven.First ];
				driven.First = ( driven.First + 1 ) % Capacity;
				driven.Count--;
				driven.Coasting = 0;

				RigidPose current = body.Pose;
				Vector3 linear = ( target.Position - current.Position ) * inverseDt;
				// q' = 0.5 w q  ->  w = 2 log( target * inverse( current ) ) / dt, the short way round
				Quaternion delta = Quaternion.Concatenate( Quaternion.Conjugate( current.Orientation ), target.Orientation );
				Vector3 angular = LogVector( delta ) * ( 2 * inverseDt );
				if ( linear == Vector3.Zero && angular == Vector3.Zero && body.Velocity.Linear == Vector3.Zero && body.Velocity.Angular == Vector3.Zero )
				{
					continue; // standing still: let it (and what rests on it) fall asleep
				}
				body.Velocity.Linear = linear;
				body.Velocity.Angular = angular;
				if ( !body.Awake )
				{
					body.Awake = true;
				}
			}
		}

		/// <summary>The vector part of log(q) for a unit quaternion: axis * (angle / 2).</summary>
		private static Vector3 LogVector( Quaternion q )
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
	}
}