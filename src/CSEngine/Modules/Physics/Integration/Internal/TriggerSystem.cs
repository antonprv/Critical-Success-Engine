// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSPhysics;
using CSPhysics.Collidables;
using CSPhysics.CollisionDetection;
using CSPhysics.Utilities;
using CSPhysics.Utilities.Memory;

using FastMath;

using System;
using System.Collections.Generic;
using System.Numerics;


namespace Physics.Internal
{
	/// <summary>
	/// Triggers as Box3D's sensors (box3d/src/sensor.c): they are not in the contact pipeline at all, and once a step each
	/// trigger finds what is inside it. That is cheap - one broad phase query and one exact test per candidate, no
	/// contact manifolds, no constraints - and always right:
	/// <list type="bullet">
	/// <item>a sleeping body stays inside (sleeping bodies are still in the broad phase), so it never exits by falling asleep;</item>
	/// <item>a trigger moved onto a sleeping body finds it (the query uses the trigger's pose, not the solver's state);</item>
	/// <item>a body that goes away, or a trigger removed, exits; a handle taken by a new body is a new visitor;</item>
	/// <item>a fast body that crossed a trigger within one step is caught by the physics' continuous pass
	/// (<see cref="ContinuousCollision"/>, which sweeps every fast body - no flag needed): it enters that step and exits
	/// the next.</item>
	/// </list>
	/// Triggers detect bodies (dynamic and kinematic) that pass the layer filter, not statics and not other triggers.
	/// Each trigger keeps its visitors sorted, so the events come from a merge of two sorted lists. Nothing is allocated
	/// per step once the lists have grown.
	/// </summary>
	internal sealed class TriggerSystem
	{
		/// <summary>A body inside a trigger: its packed reference and generation (one sort key), and its owner.</summary>
		private readonly struct Visitor : IComparable<Visitor>
		{
			public readonly ulong Key;
			public readonly int OwnerId;

			public Visitor( CollidableReference collidable, uint generation, int ownerId )
			{
				Key = ( (ulong)collidable.Packed << 32 ) | generation;
				OwnerId = ownerId;
			}

			public int CompareTo( Visitor other ) => Key.CompareTo( other.Key );
		}

		private sealed class Trigger
		{
			public CollidableReference Collidable;
			public CollidableUserData Data;
			public List<Visitor> Previous = new List<Visitor>();
			public List<Visitor> Current = new List<Visitor>();

			/// <summary>Fast bodies caught by a sweep this step (inside for this step only).</summary>
			public readonly List<Visitor> Hits = new List<Visitor>();
		}

		/// <summary>Collects broad phase candidates into a list the system keeps.</summary>
		private struct Collector : IBreakableForEach<CollidableReference>
		{
			public List<CollidableReference> Found;

			public bool LoopBody( CollidableReference collidable )
			{
				Found.Add( collidable );
				return true;
			}
		}

		private readonly Simulation _simulation;
		private readonly BufferPool _pool;
		private readonly CollidableView _view;
		private readonly List<Trigger> _triggers = new List<Trigger>();
		private readonly Dictionary<uint, Trigger> _byCollidable = new Dictionary<uint, Trigger>();
		private readonly List<Trigger> _removed = new List<Trigger>();
		private readonly List<CollidableReference> _found = new List<CollidableReference>();

		public TriggerSystem( Simulation simulation, BufferPool pool, CollidableView view )
		{
			_simulation = simulation;
			_pool = pool;
			_view = view;
		}

		public void AddTrigger( CollidableReference collidable, CollidableUserData data )
		{
			Trigger trigger = new Trigger { Collidable = collidable, Data = data };
			_triggers.Add( trigger );
			_byCollidable[ collidable.Packed ] = trigger;
		}

		/// <summary>A body or static was removed: if it was a trigger, everything in it exits at the next step.</summary>
		public void Removed( CollidableReference collidable )
		{
			if ( !_byCollidable.Remove( collidable.Packed, out Trigger? trigger ) )
			{
				return;
			}
			_triggers.Remove( trigger );
			_removed.Add( trigger );
		}

		/// <summary>
		/// A fast body crossed a trigger during the step (the physics' continuous pass saw it): it is inside for this step,
		/// even if it is gone by the end of it.
		/// </summary>
		public void Crossed( CollidableReference sensor, CollidableReference body )
		{
			if ( !_byCollidable.TryGetValue( sensor.Packed, out Trigger? trigger ) )
			{
				return;
			}
			CollidableUserData data = _view.Data( body );
			if ( data.Kind != PhysicsObjectKind.Trigger && trigger.Data.CanInteractWith( data ) )
			{
				trigger.Hits.Add( new Visitor( body, data.Generation, data.OwnerId ) );
			}
		}

		/// <summary>After the step: every trigger's visitors, and the enter and exit events that changed.</summary>
		public void AfterStep( List<OverlapEvent> events )
		{
			foreach ( Trigger trigger in _removed )
			{
				foreach ( Visitor visitor in trigger.Previous )
				{
					events.Add( new OverlapEvent( trigger.Data.OwnerId, visitor.OwnerId, false ) );
				}
			}
			_removed.Clear();

			if ( _triggers.Count == 0 )
			{
				return;
			}

			foreach ( Trigger trigger in _triggers )
			{
				FindVisitors( trigger );
				Report( trigger, events );
			}
		}

		private void Pose( CollidableReference collidable, out RigidPose pose, out TypedIndex shape )
		{
			if ( collidable.Mobility == CollidableMobility.Static )
			{
				StaticReference reference = _simulation.Statics[ collidable.StaticHandle ];
				pose = reference.Pose;
				shape = reference.Shape;
				return;
			}
			BodyReference body = _simulation.Bodies[ collidable.BodyHandle ];
			pose = body.Pose;
			shape = body.Collidable.Shape;
		}

		private void FindVisitors( Trigger trigger )
		{
			(trigger.Previous, trigger.Current) = (trigger.Current, trigger.Previous);
			List<Visitor> current = trigger.Current;
			current.Clear();
			current.AddRange( trigger.Hits );
			trigger.Hits.Clear();

			Pose( trigger.Collidable, out RigidPose pose, out TypedIndex shape );
			_simulation.Shapes.UpdateBounds( pose, shape, out BoundingBox bounds );
			_found.Clear();
			Collector collector = new Collector { Found = _found };
			_simulation.BroadPhase.GetOverlaps( bounds, _pool, ref collector );

			foreach ( CollidableReference candidate in _found )
			{
				if ( candidate.Mobility == CollidableMobility.Static || candidate.Packed == trigger.Collidable.Packed )
				{
					continue;
				}
				CollidableUserData data = _view.Data( candidate );
				if ( data.Kind == PhysicsObjectKind.Trigger || !trigger.Data.CanInteractWith( data ) )
				{
					continue;
				}
				if ( _simulation.Overlaps( shape, pose, candidate, _pool ) )
				{
					current.Add( new Visitor( candidate, data.Generation, data.OwnerId ) );
				}
			}

			current.Sort();
			// A swept hit that is also inside now is one visitor.
			int unique = 0;
			for ( int i = 0; i < current.Count; i++ )
			{
				if ( unique == 0 || current[ i ].Key != current[ unique - 1 ].Key )
				{
					current[ unique++ ] = current[ i ];
				}
			}
			current.RemoveRange( unique, current.Count - unique );
		}

		/// <summary>Merges the sorted visitor lists of the last step and this one: who left, who came.</summary>
		private static void Report( Trigger trigger, List<OverlapEvent> events )
		{
			List<Visitor> before = trigger.Previous;
			List<Visitor> now = trigger.Current;
			int owner = trigger.Data.OwnerId;
			int i = 0;
			int j = 0;
			while ( i < before.Count || j < now.Count )
			{
				if ( j == now.Count || ( i < before.Count && before[ i ].Key < now[ j ].Key ) )
				{
					events.Add( new OverlapEvent( owner, before[ i++ ].OwnerId, false ) );
				}
				else if ( i == before.Count || now[ j ].Key < before[ i ].Key )
				{
					events.Add( new OverlapEvent( owner, now[ j++ ].OwnerId, true ) );
				}
				else
				{
					i++;
					j++;
				}
			}
		}
	}
}