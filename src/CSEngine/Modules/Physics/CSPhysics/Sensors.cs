// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.
// Sensors after Box3D (box3d/src/sensor.c, b3OverlapSensors and b3SensorTask; MIT, © 2026 Erin Catto): rewritten in C#
// for CSPhysics.

using CSPhysics.Collidables;
using CSPhysics.CollisionDetection;
using CSPhysics.Utilities;
using CSPhysics.Utilities.Memory;

using System;
using System.Collections.Generic;
using System.Threading;

namespace CSPhysics
{
	/// <summary>Who a sensor detects, and the identities its events carry. Called from worker threads: read only.</summary>
	public interface ISensorCallbacks
	{
		/// <summary>
		/// Whether <paramref name="sensor"/> detects <paramref name="candidate"/> (a body that is not a sensor; layers and
		/// such), and the candidate's <paramref name="generation"/> (a handle taken by a new body is a new visitor) and
		/// <paramref name="ownerId"/>.
		/// </summary>
		bool Detects( CollidableReference sensor, CollidableReference candidate, out uint generation, out int ownerId );

		/// <summary>The owner id a sensor's events carry.</summary>
		int OwnerOf( CollidableReference sensor );
	}

	/// <summary>A body entered or left a sensor this step.</summary>
	public readonly struct SensorEvent
	{
		public readonly int SensorOwner;
		public readonly int VisitorOwner;
		public readonly bool Entered;

		public SensorEvent( int sensorOwner, int visitorOwner, bool entered )
		{
			SensorOwner = sensorOwner;
			VisitorOwner = visitorOwner;
			Entered = entered;
		}
	}

	/// <summary>
	/// Sensors as Box3D's: they are not in the contact pipeline at all (the narrow phase makes no contacts for them, so
	/// they push and wake nothing), and once a step each sensor finds what is inside it - one broad phase query and one
	/// exact test per candidate. Always right:
	/// <list type="bullet">
	/// <item>a sleeping body stays inside (sleeping bodies are still in the broad phase), it never exits by falling asleep;</item>
	/// <item>a sensor moved onto a sleeping body finds it (the query uses the sensor's pose, not the solver's state);</item>
	/// <item>a body that goes away, or a sensor removed, exits; a handle taken by a new body is a new visitor;</item>
	/// <item>a fast body that crossed a sensor within one step is reported by the <see cref="ContinuousCollision"/> pass,
	/// which sweeps every fast body: it enters that step and exits the next.</item>
	/// </list>
	/// Sensors run in parallel on the thread dispatcher. A static sensor with no awake body in its bounds and no awake body
	/// inside keeps who it had - nothing there could have moved - unless the world changed (<see cref="Invalidate"/>). Each sensor keeps its
	/// visitors sorted, so the events come from a merge of two sorted lists; nothing is allocated per step once the
	/// lists have grown.
	/// </summary>
	public sealed class Sensors
	{
		/// <summary>A body inside a sensor: its packed reference and generation (one sort key), and its owner.</summary>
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

		private sealed class Sensor
		{
			public CollidableReference Collidable;
			public int OwnerId;
			public List<Visitor> Previous = new List<Visitor>();
			public List<Visitor> Current = new List<Visitor>();

			/// <summary>Fast bodies the continuous pass saw cross it this step (inside for this step only).</summary>
			public readonly List<Visitor> Hits = new List<Visitor>();

			/// <summary>Whether this step's query ran (otherwise the visitors are last step's and nothing changed).</summary>
			public bool Updated;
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

		/// <summary>Stops at the first leaf: is anything there at all.</summary>
		private struct Any : IBreakableForEach<int>
		{
			public bool Found;

			public bool LoopBody( int leaf )
			{
				Found = true;
				return false;
			}
		}

		private readonly Simulation _simulation;
		private readonly List<Sensor> _sensors = new List<Sensor>();
		private readonly Dictionary<uint, Sensor> _byCollidable = new Dictionary<uint, Sensor>();
		private readonly List<Sensor> _removed = new List<Sensor>();
		private readonly List<SensorEvent> _events = new List<SensorEvent>();
		private List<CollidableReference>[] _found = Array.Empty<List<CollidableReference>>();
		private readonly Action<int> _worker;
		private IThreadDispatcher _dispatcher;
		private int _next;
		private bool _invalid = true;

		/// <summary>Who sensors detect. None: no sensor detects anything.</summary>
		public ISensorCallbacks Callbacks;

		/// <summary>Sensors whose query ran in the last update (the rest kept their visitors; diagnostics and tests).</summary>
		public int UpdatedCount { get; private set; }

		public int Count => _sensors.Count;

		internal Sensors( Simulation simulation )
		{
			_simulation = simulation;
			_worker = Work;
		}

		public void Add( CollidableReference collidable )
		{
			Sensor sensor = new Sensor { Collidable = collidable, OwnerId = Callbacks?.OwnerOf( collidable ) ?? 0 };
			_sensors.Add( sensor );
			_byCollidable[ collidable.Packed ] = sensor;
			_invalid = true;
		}

		/// <summary>A collidable is about to be removed: if it is a sensor, everything in it exits at the next update.</summary>
		public void Removed( CollidableReference collidable )
		{
			_invalid = true;
			if ( !_byCollidable.Remove( collidable.Packed, out Sensor sensor ) )
			{
				return;
			}
			_sensors.Remove( sensor );
			_removed.Add( sensor );
		}

		public bool Contains( CollidableReference collidable ) => _byCollidable.ContainsKey( collidable.Packed );

		/// <summary>
		/// Something every static sensor must look at again: a body or static added or removed, a body teleported, a
		/// shape swapped. Without it a static sensor with no awake body in its bounds keeps its visitors.
		/// </summary>
		public void Invalidate() => _invalid = true;

		/// <summary>A fast body crossed a sensor during the step: it is inside for this step, even if gone by its end.</summary>
		internal void Crossed( CollidableReference sensor, CollidableReference body )
		{
			if ( Callbacks != null && _byCollidable.TryGetValue( sensor.Packed, out Sensor found ) &&
				Callbacks.Detects( sensor, body, out uint generation, out int ownerId ) )
			{
				found.Hits.Add( new Visitor( body, generation, ownerId ) );
			}
		}

		/// <summary>The enter and exit events of the last <see cref="Update"/>.</summary>
		public ReadOnlySpan<SensorEvent> Events => System.Runtime.InteropServices.CollectionsMarshal.AsSpan( _events );

		/// <summary>After the step: every sensor's visitors, and the enter and exit events that changed (<see cref="Events"/>).</summary>
		public unsafe void Update( IThreadDispatcher dispatcher )
		{
			List<SensorEvent> events = _events;
			events.Clear();
			foreach ( Sensor sensor in _removed )
			{
				foreach ( Visitor visitor in sensor.Previous )
				{
					events.Add( new SensorEvent( sensor.OwnerId, visitor.OwnerId, false ) );
				}
			}
			_removed.Clear();
			UpdatedCount = 0;
			if ( _sensors.Count == 0 || Callbacks == null )
			{
				_invalid = false;
				return;
			}

			int workers = dispatcher == null ? 1 : Math.Min( dispatcher.ThreadCount, _sensors.Count );
			if ( _found.Length < workers )
			{
				Array.Resize( ref _found, workers );
				for ( int i = 0; i < workers; i++ )
				{
					_found[ i ] ??= new List<CollidableReference>();
				}
			}
			_dispatcher = dispatcher;
			_next = -1;
			if ( workers > 1 )
			{
				dispatcher.DispatchWorkers( _worker, workers );
			}
			else
			{
				Work( 0 );
			}
			_dispatcher = null;
			_invalid = false;

			// in the order the sensors were added: the events of a step are the same on every thread count
			foreach ( Sensor sensor in _sensors )
			{
				if ( sensor.Updated )
				{
					UpdatedCount++;
					ReportInternal( sensor, events );
				}
			}
		}

		private void Work( int workerIndex )
		{
			BufferPool pool = _dispatcher == null ? _simulation.BufferPool : _dispatcher.WorkerPools[ workerIndex ];
			List<CollidableReference> found = _found[ workerIndex ];
			int index;
			while ( ( index = Interlocked.Increment( ref _next ) ) < _sensors.Count )
			{
				Sensor sensor = _sensors[ index ];
				GetPoseInternal( sensor.Collidable, out RigidPose pose, out TypedIndex shape );
				_simulation.Shapes.UpdateBounds( pose, shape, out BoundingBox bounds );
				sensor.Updated = _invalid || sensor.Hits.Count > 0 || sensor.Collidable.Mobility != CollidableMobility.Static ||
					AnyVisitorAwake( sensor ) || AnyAwakeInternal( bounds, pool );
				if ( sensor.Updated )
				{
					FindVisitorsInternal( sensor, pose, shape, bounds, found, pool );
				}
			}
		}

		/// <summary>Whether a body inside the sensor is awake: it may have left (a crossing seen last step has).</summary>
		private bool AnyVisitorAwake( Sensor sensor )
		{
			foreach ( Visitor visitor in sensor.Current )
			{
				CollidableReference collidable = default;
				collidable.Packed = (uint)( visitor.Key >> 32 );
				BodyHandle body = collidable.BodyHandle;
				if ( !_simulation.Bodies.BodyExists( body ) || _simulation.Bodies.HandleToLocation[ body.Value ].SetIndex == 0 )
				{
					return true;
				}
			}
			return false;
		}

		/// <summary>Whether any awake body's bounds overlap <paramref name="bounds"/> (only those can have moved in or out).</summary>
		private bool AnyAwakeInternal( in BoundingBox bounds, BufferPool pool )
		{
			Any any = default;
			_simulation.BroadPhase.ActiveTree.GetOverlaps( bounds, pool, ref any );
			return any.Found;
		}

		private void GetPoseInternal( CollidableReference collidable, out RigidPose pose, out TypedIndex shape )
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

		private void FindVisitorsInternal( Sensor sensor, in RigidPose pose, TypedIndex shape, in BoundingBox bounds,
			List<CollidableReference> found, BufferPool pool )
		{
			(sensor.Previous, sensor.Current) = (sensor.Current, sensor.Previous);
			List<Visitor> current = sensor.Current;
			current.Clear();
			current.AddRange( sensor.Hits );
			sensor.Hits.Clear();

			found.Clear();
			Collector collector = new Collector { Found = found };
			_simulation.BroadPhase.GetOverlaps( bounds, pool, ref collector );
			foreach ( CollidableReference candidate in found )
			{
				if ( candidate.Mobility == CollidableMobility.Static || _byCollidable.ContainsKey( candidate.Packed ) )
				{
					continue;
				}
				if ( Callbacks.Detects( sensor.Collidable, candidate, out uint generation, out int ownerId ) &&
					_simulation.Overlaps( shape, pose, candidate, pool ) )
				{
					current.Add( new Visitor( candidate, generation, ownerId ) );
				}
			}

			current.Sort();
			// a crossing seen by the continuous pass that is also inside now is one visitor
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

		/// <summary>Merges the sorted visitor lists of the last update and this one: who left, who came.</summary>
		private static void ReportInternal( Sensor sensor, List<SensorEvent> events )
		{
			List<Visitor> before = sensor.Previous;
			List<Visitor> now = sensor.Current;
			int owner = sensor.OwnerId;
			int i = 0;
			int j = 0;
			while ( i < before.Count || j < now.Count )
			{
				if ( j == now.Count || ( i < before.Count && before[ i ].Key < now[ j ].Key ) )
				{
					events.Add( new SensorEvent( owner, before[ i++ ].OwnerId, false ) );
				}
				else if ( i == before.Count || now[ j ].Key < before[ i ].Key )
				{
					events.Add( new SensorEvent( owner, now[ j++ ].OwnerId, true ) );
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