// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSPhysics;
using CSPhysics.Collidables;
using CSPhysics.Utilities;
using CSPhysics.Utilities.Memory;

using FastMath;
using FastMath.Extensions;
using Physics.Internal;

using System;
using System.Collections.Generic;
using System.Numerics;
using System.Runtime.InteropServices;

namespace Physics
{
	/// <summary>
	/// Owns and steps a CSPhysics simulation. This is the entire public surface of
	/// Physics - every method here takes and returns only primitives,
	/// System.Numerics types, and this assembly's own opaque handles/result structs. No
	/// CSPhysics/CSPhysics.Utilities type is ever exposed, so consumers (the Godot-side glue
	/// project) never need a reference to those assemblies, only to this one.
	///
	/// Typical usage from the Godot side, once per physics tick:
	///   List&lt;OverlapEvent&gt; events = world.Step(delta);
	///   foreach (OverlapEvent overlapEvent in events) { ... resolve OwnerIdA/B to Node3D, raise Entered/Exited ... }
	/// </summary>
	public sealed class PhysicsWorld : IDisposable
	{
		private readonly Simulation _simulation;
		private readonly BufferPool _pool;
		private readonly ThreadDispatcher? _dispatcher;
		private readonly CollidableProperty<FPhysicsCollidableUserData> _properties;
		private readonly CSPhysicsContactPairSink _sink;
		private readonly FPhysicsNarrowPhaseCallbacks _callbacks;

		// Per-shape unit-mass inertia factory, keyed by the shape's packed TypedIndex. Only
		// populated for convex shapes (mesh shapes are static-only and never need inertia).
		private readonly Dictionary<uint, Func<float, BodyInertia>> _inertiaFactories =
			new Dictionary<uint, Func<float, BodyInertia>>();

		private readonly CSPhysicsCollidableView _view;
		private readonly CSPhysicsContactEvents _contacts = new CSPhysicsContactEvents();
		private readonly CSPhysicsKinematicTargets _kinematics = new CSPhysicsKinematicTargets();
		private readonly CSPhysicsCharacterMover _mover;
		private readonly CSCharacterControllers _controllers;
		private readonly CSPhysicsSurfacePushOut _surfaces;
		private readonly Vector3 _gravity;
		private Vector3 WorldUp => _controllers.ZUp ? Vector3.UnitZ : Vector3.UnitY;

		/// <summary>The body of each owner id (bodies only: what a character may stand on and be carried by).</summary>
		private readonly Dictionary<int, BodyHandle> _ownerBodies = new Dictionary<int, BodyHandle>();

		/// <summary>This step's events, handed out as a span: the list is reused, so stepping allocates nothing.</summary>
		private readonly List<OverlapEvent> _events = new List<OverlapEvent>( 64 );

		/// <summary>A body or static was removed since the last step (see CSPhysicsContactEvents.Update).</summary>
		private bool _removals;

		// How many collidables each body / static handle has had (see FPhysicsCollidableUserData.Generation).
		private uint[] _bodyGenerations = new uint[ 256 ];
		private uint[] _staticGenerations = new uint[ 256 ];

		public int ThreadCount => _dispatcher?.ThreadCount ?? 1;

		/// <summary>The simulation underneath (tests and measurements).</summary>
		internal Simulation Simulation => _simulation;

		public PhysicsWorld( PhysicsWorldSettings settings )
		{
			_pool = new BufferPool();
			_gravity = settings.Gravity;
			_controllers = new CSCharacterControllers( settings.ZUp );
			_properties = new CollidableProperty<FPhysicsCollidableUserData>( _pool );
			if ( settings.UseMultithreading )
			{
				int threadCount = settings.ThreadCount > 0 ? settings.ThreadCount : FMath.Max( 1, Environment.ProcessorCount - 1 );
				_dispatcher = threadCount > 1 ? new ThreadDispatcher( threadCount ) : null;
			}
			_sink = new CSPhysicsContactPairSink( _dispatcher?.ThreadCount ?? 1 );

			_callbacks = new FPhysicsNarrowPhaseCallbacks(
				_properties,
				_sink,
				settings.FrictionCoefficient,
				settings.MaximumRecoveryVelocity
			);

			_simulation = Simulation.Create(
				_pool,
				_callbacks,
				new FPhysicsPoseIntegratorCallbacks( settings.Gravity ),
				new SolveDescription( settings.VelocityIterations, settings.Substeps ),
				CSPhysicsSimulationTypes.CreateCollisionTaskRegistry(),
				CSPhysicsSimulationTypes.CreateSweepTaskRegistry(),
				DefaultTypes.RegisterContactTypes
			);
			_view = new CSPhysicsCollidableView( _simulation, _callbacks );
			_mover = new CSPhysicsCharacterMover( _simulation, _callbacks, _pool );
			_surfaces = new CSPhysicsSurfacePushOut( _simulation );
			_simulation.Continuous.Callbacks = new CSPhysicsContinuousCallbacks( _view );
			_simulation.Sensors.Callbacks = new CSPhysicsSensorCallbacks( _view );
		}

		public void Dispose()
		{
			_simulation.Dispose();
			_dispatcher?.Dispose();
			_pool.Clear();
		}

		#region Stepping & overlap events

		/// <summary>
		/// Advances the simulation by <paramref name="dt"/> and returns this step's overlap transitions: solid contacts that
		/// began or ended, and bodies that entered or left triggers (the trigger is OwnerIdA). Contacts and trigger stays
		/// hold while the bodies sleep. The span is valid until the next Step; nothing is allocated.
		/// </summary>
		public ReadOnlySpan<OverlapEvent> Step( float dt )
		{
			StepTimings timings = _simulation.Timings;
			timings.Begin();
			_events.Clear();
			_surfaces.Apply( dt );
			_controllers.Step( this, dt, _gravity );
			_kinematics.Apply( _simulation.Bodies, dt );
			timings.End( StepPhase.Before );
			bool isSimulationPaused = dt == 0;
			_simulation.Timestep( dt, _dispatcher, isSimulationPaused );
			timings.Begin();
			_contacts.Update( _sink.DrainAndReset(), _view, _events, _removals );
			_removals = false;
			_simulation.Sensors.Update( _dispatcher );
			foreach ( SensorEvent e in _simulation.Sensors.Events )
			{
				_events.Add( new OverlapEvent( e.SensorOwner, e.VisitorOwner, e.Entered ) );
			}
			timings.End( StepPhase.After );
			return CollectionsMarshal.AsSpan( _events );
		}

		/// <summary>
		/// The bodies that are awake after the last step, with their poses and velocities: the only ones that moved (a
		/// sleeping body stays where it fell asleep, as Box3D's body move events). A struct enumerator over the simulation's
		/// active set: nothing is allocated, and nothing is looked up by handle.
		/// </summary>
		public ActiveBodyEnumerable ActiveBodies => new ActiveBodyEnumerable( _simulation.Bodies );

		/// <summary>Whether fast bodies sweep their path after the solver (on by default; off only to measure what it costs).</summary>
		public bool ContinuousCollision
		{
			get => _simulation.Continuous.Enabled;
			set => _simulation.Continuous.Enabled = value;
		}

		/// <summary>Where the last step's time went, in milliseconds by <see cref="StepPhase"/> (diagnostics).</summary>
		public ReadOnlySpan<double> StepPhaseMilliseconds => _simulation.Timings.Milliseconds;

		/// <summary>Bodies that moved far for their size in the last step and swept their path (diagnostics).</summary>
		public int ContinuousFastBodies => _simulation.Continuous.FastBodyCount;

		/// <summary>Bodies the last step's sweeps stopped at an impact (diagnostics).</summary>
		public int ContinuousImpacts => _simulation.Continuous.ImpactCount;

		/// <summary>Triggers whose query ran in the last step; the rest had nothing awake near them (diagnostics).</summary>
		public int TriggersUpdated => _simulation.Sensors.UpdatedCount;

		/// <summary>
		/// Writes the awake bodies into <paramref name="destination"/>, 14 numbers each: [id, position(3), orientation(4),
		/// linear velocity(3), angular velocity(3)], where the id is <paramref name="idsByHandle"/>[the body's handle] and
		/// bodies whose id is 0 are skipped. Returns how many numbers were written. The bridge's snapshot: one pass over the
		/// active set's memory, without building an <see cref="ActiveBody"/> per body.
		/// </summary>
		public int WriteActiveBodies( Span<double> destination, ReadOnlySpan<int> idsByHandle )
		{
			ref BodySet set = ref _simulation.Bodies.ActiveSet;
			int written = 0;
			for ( int index = 0; index < set.Count; index++ )
			{
				int handle = set.IndexToHandle[ index ].Value;
				int id = handle < idsByHandle.Length ? idsByHandle[ handle ] : 0;
				if ( id == 0 )
				{
					continue;
				}
				ref MotionState motion = ref set.DynamicsState[ index ].Motion;
				Span<double> body = destination.Slice( written, 14 );
				body[ 0 ] = id;
				body[ 1 ] = motion.Pose.Position.X;
				body[ 2 ] = motion.Pose.Position.Y;
				body[ 3 ] = motion.Pose.Position.Z;
				body[ 4 ] = motion.Pose.Orientation.X;
				body[ 5 ] = motion.Pose.Orientation.Y;
				body[ 6 ] = motion.Pose.Orientation.Z;
				body[ 7 ] = motion.Pose.Orientation.W;
				body[ 8 ] = motion.Velocity.Linear.X;
				body[ 9 ] = motion.Velocity.Linear.Y;
				body[ 10 ] = motion.Velocity.Linear.Z;
				body[ 11 ] = motion.Velocity.Angular.X;
				body[ 12 ] = motion.Velocity.Angular.Y;
				body[ 13 ] = motion.Velocity.Angular.Z;
				written += 14;
			}
			return written;
		}

		/// <summary>See <see cref="ActiveBodies"/>.</summary>
		public readonly struct ActiveBodyEnumerable
		{
			private readonly Bodies _bodies;

			internal ActiveBodyEnumerable( Bodies bodies ) => _bodies = bodies;

			public int Count => _bodies.ActiveSet.Count;

			public Enumerator GetEnumerator() => new Enumerator( _bodies );

			public struct Enumerator
			{
				private readonly Bodies _bodies;
				private int _index;

				internal Enumerator( Bodies bodies )
				{
					_bodies = bodies;
					_index = -1;
				}

				public bool MoveNext() => ++_index < _bodies.ActiveSet.Count;

				public readonly ActiveBody Current
				{
					get
					{
						ref BodySet set = ref _bodies.ActiveSet;
						ref MotionState motion = ref set.DynamicsState[ _index ].Motion;
						return new ActiveBody(
							new BodyHandle( set.IndexToHandle[ _index ].Value ),
							new PhysicsTransform( motion.Pose.Position, motion.Pose.Orientation ),
							motion.Velocity.Linear,
							motion.Velocity.Angular );
					}
				}
			}
		}

		/// <summary>The next generation of a handle: the collidable that now has it is not the one that had it before.</summary>
		private static uint NextGeneration( ref uint[] generations, int handle )
		{
			if ( handle >= generations.Length )
			{
				Array.Resize( ref generations, FMath.Max( handle + 1, generations.Length * 2 ) );
			}
			return ++generations[ handle ];
		}

		/// <summary>Stores a new collidable's data; a trigger also joins the trigger system.</summary>
		private FPhysicsCollidableUserData Register( CollidableReference collidable, uint layer, uint mask, int ownerId, PhysicsObjectKind kind )
		{
			FPhysicsCollidableUserData data = new FPhysicsCollidableUserData
			{
				Layer = layer,
				Mask = mask,
				Kind = kind,
				OwnerId = ownerId,
				Generation = collidable.Mobility == CollidableMobility.Static
					? NextGeneration( ref _staticGenerations, collidable.StaticHandle.Value )
					: NextGeneration( ref _bodyGenerations, collidable.BodyHandle.Value ),
			};
			if ( collidable.Mobility != CollidableMobility.Static )
			{
				_ownerBodies[ ownerId ] = new BodyHandle( collidable.BodyHandle.Value );
			}
			// A new handle may exceed the property buffers' initial capacity.
			// The indexers require an existing slot; Allocate grows the buffer.
			_properties.Allocate( collidable ) = data;
			if ( kind == PhysicsObjectKind.Trigger )
			{
				_simulation.Sensors.Add( collidable );
			}
			else
			{
				// a new body or static: every static trigger looks again (it may be put asleep, or be a static, inside one)
				_simulation.Sensors.Invalidate();
			}
			return data;
		}

		#endregion

		#region Shapes

		public ShapeHandle AddBoxShape( Vector3 size )
		{
			Box shape = new Box( size.X, size.Y, size.Z );
			TypedIndex index = _simulation.Shapes.Add( shape );
			_inertiaFactories[ index.Packed ] = ( float mass ) => shape.ComputeInertia( mass );
			return new ShapeHandle( index.Packed );
		}

		public ShapeHandle AddSphereShape( float radius )
		{
			Sphere shape = new Sphere( radius );
			TypedIndex index = _simulation.Shapes.Add( shape );
			_inertiaFactories[ index.Packed ] = ( float mass ) => shape.ComputeInertia( mass );
			return new ShapeHandle( index.Packed );
		}

		/// <summary><paramref name="cylinderLength"/> is the straight segment only (not the total capped length) - convert on the caller's side if your source data uses total height.</summary>
		public ShapeHandle AddCapsuleShape( float radius, float cylinderLength )
		{
			Capsule shape = new Capsule( radius, cylinderLength );
			TypedIndex index = _simulation.Shapes.Add( shape );
			_inertiaFactories[ index.Packed ] = ( float mass ) => shape.ComputeInertia( mass );
			return new ShapeHandle( index.Packed );
		}

		public ShapeHandle AddCylinderShape( float radius, float height )
		{
			Cylinder shape = new Cylinder( radius, height );
			TypedIndex index = _simulation.Shapes.Add( shape );
			_inertiaFactories[ index.Packed ] = ( float mass ) => shape.ComputeInertia( mass );
			return new ShapeHandle( index.Packed );
		}

		/// <summary>
		/// Builds a convex hull from a point cloud (e.g. one map brush's vertices). CSPhysics
		/// internally re-centers the hull on its own centroid - <paramref name="centroidOffset"/>
		/// is that offset in the input points' local space; add it (rotated by whatever
		/// orientation you place the body at) to the source origin when building the pose, or the
		/// hull will appear shifted relative to whatever you were expecting to align it to.
		/// </summary>
		public ShapeHandle AddConvexHullShape( ReadOnlySpan<Vector3> points, float mass, out Vector3 centroidOffset )
		{
			_pool.Take<Vector3>( points.Length, out Buffer<Vector3> buffer );
			for ( int i = 0; i < points.Length; i++ )
			{
				buffer[ i ] = points[ i ];
			}

			ConvexHullHelper.CreateShape( buffer, _pool, out HullData hullData, out Vector3 center, out ConvexHull hull );
			hullData.Dispose( _pool );
			_pool.Return( ref buffer );

			TypedIndex index = _simulation.Shapes.Add( hull );
			_inertiaFactories[ index.Packed ] = ( float mass2 ) => hull.ComputeInertia( mass2 );
			centroidOffset = center;
			return new ShapeHandle( index.Packed );
		}

		/// <summary>
		/// Builds a static, BVH-accelerated triangle mesh shape from a flat triangle soup
		/// (length must be a multiple of 3). Static-only - do not use with AddDynamicBody.
		/// </summary>
		public ShapeHandle AddTriangleMeshShape( ReadOnlySpan<Vector3> triangleVertices, Vector3 scale )
		{
			if ( triangleVertices.Length % 3 != 0 )
			{
				throw new ArgumentException( "Triangle vertex count must be a multiple of 3.", nameof( triangleVertices ) );
			}

			int triangleCount = triangleVertices.Length / 3;
			_pool.Take<Triangle>( triangleCount, out Buffer<Triangle> triangles );
			for ( int i = 0; i < triangleCount; i++ )
			{
				triangles[ i ] = new Triangle( triangleVertices[ i * 3 ], triangleVertices[ i * 3 + 1 ], triangleVertices[ i * 3 + 2 ] );
			}

			Mesh mesh = new Mesh( triangles, scale, _pool );
			TypedIndex index = _simulation.Shapes.Add( mesh );
			return new ShapeHandle( index.Packed );
			// No inertia factory registered - AddDynamicBody will reject this shape, by design.
		}

		/// <summary>
		/// Builds a static triangle mesh shape from an indexed mesh - xyz per vertex, three indices per triangle wound
		/// counter-clockwise seen from outside - as the SDF mesh chunks come (the same buffers the renderer draws).
		/// Triangles are one-sided and the simulation's front faces are clockwise, so each is turned over here.
		/// Triangles without area are left out: they spoil contacts. Returns false (and no shape) when nothing is left.
		/// Static-only.
		/// </summary>
		public bool TryAddIndexedMeshShape(
			ReadOnlySpan<float> positions,
			ReadOnlySpan<ushort> indices,
			Vector3 scale,
			out ShapeHandle shape
		)
		{
			if ( positions.Length % 3 != 0 || indices.Length % 3 != 0 )
			{
				throw new ArgumentException( "Positions and indices must come in threes." );
			}

			int count = 0;
			_pool.Take<Triangle>( indices.Length / 3, out Buffer<Triangle> triangles );
			for ( int i = 0; i < indices.Length; i += 3 )
			{
				Vector3 a = Vertex( positions, indices[ i ] );
				Vector3 b = Vertex( positions, indices[ i + 1 ] );
				Vector3 c = Vertex( positions, indices[ i + 2 ] );

				if ( Vector3.Cross( b - a, c - a ).LengthSquared() > 1e-12f )
				{
					triangles[ count++ ] = new Triangle( a, c, b );
				}
			}

			if ( count == 0 )
			{
				_pool.Return( ref triangles );
				shape = default;
				return false;
			}

			Mesh mesh = new Mesh( triangles.Slice( count ), scale, _pool );
			shape = new ShapeHandle( _simulation.Shapes.Add( mesh ).Packed );
			return true;
		}

		private static Vector3 Vertex( ReadOnlySpan<float> positions, int index ) =>
			new Vector3( positions[ index * 3 ], positions[ index * 3 + 1 ], positions[ index * 3 + 2 ] );

		/// <summary>
		/// Removes a shape and gives its memory back (a mesh's triangles and tree). Nothing may use it any more: remove
		/// or reshape its statics first.
		/// </summary>
		public void RemoveShape( ShapeHandle shape )
		{
			TypedIndex index = new TypedIndex { Packed = shape.Packed };

			_inertiaFactories.Remove( shape.Packed );
			_simulation.Shapes.RemoveAndDispose( index, _pool );
			_simulation.Continuous.ShapeChanged( index );
		}

		#endregion

		#region Bodies & statics

		public BodyHandle AddDynamicBody(
			PhysicsTransform pose,
			ShapeHandle shape,
			float mass,
			uint layer,
			uint mask,
			int ownerId,
			PhysicsObjectKind kind = PhysicsObjectKind.Solid,
			bool continuousDetection = false
		)
		{
			if ( !_inertiaFactories.TryGetValue(
				shape.Packed,
				out Func<float,
				BodyInertia>? inertiaFactory )
			   )
			{
				throw new InvalidOperationException(
					"This shape does not support dynamic bodies" +
					" (e.g. triangle meshes are static-only)." );
			}

			TypedIndex typedIndex = new TypedIndex { Packed = shape.Packed };

			CollidableDescription collidable = new CollidableDescription( typedIndex, ContinuousDetection.Discrete );

			RigidPose rigidPose = new RigidPose( pose.Position, pose.Orientation );

			BodyDescription description = BodyDescription.CreateDynamic(
				rigidPose,
				inertiaFactory( mass ),
				collidable,
				new BodyActivityDescription( 0.01f )
			);

			CSPhysics.BodyHandle handle = _simulation.Bodies.Add( description );
			Register( new CollidableReference( CollidableMobility.Dynamic, handle ), layer, mask, ownerId, kind );
			// every fast dynamic body is swept against statics after the solver; a "continuous" one is a bullet: against
			// moving bodies too (Box3D's isBullet)
			_simulation.Continuous.SetBullet( handle, continuousDetection );

			return new BodyHandle( handle.Value );
		}

		public BodyHandle AddKinematicBody(
			PhysicsTransform pose,
			ShapeHandle shape,
			uint layer,
			uint mask,
			int physicsId,
			PhysicsObjectKind kind = PhysicsObjectKind.Solid,
			bool continuousDetection = false
		)
		{
			TypedIndex typedIndex = new TypedIndex
			{
				Packed = shape.Packed
			};

			CollidableDescription collidable = new CollidableDescription( typedIndex, ContinuousDetection.Discrete );

			RigidPose rigidPose = new RigidPose( pose.Position, pose.Orientation );

			BodyDescription description = BodyDescription.CreateKinematic(
				rigidPose,
				collidable,
				new BodyActivityDescription( 0.01f )
			);

			CSPhysics.BodyHandle handle = _simulation.Bodies.Add( description );
			Register( new CollidableReference( CollidableMobility.Kinematic, handle ), layer, mask, physicsId, kind );

			return new BodyHandle( handle.Value );
		}

		public StaticHandle AddStatic(
			PhysicsTransform pose,
			ShapeHandle shape,
			uint layer,
			uint mask,
			int ownerId,
			PhysicsObjectKind kind = PhysicsObjectKind.Solid
		)
		{
			TypedIndex typedIndex = new TypedIndex
			{
				Packed = shape.Packed
			};

			RigidPose rigidPose = new RigidPose( pose.Position, pose.Orientation );

			CSPhysics.StaticHandle handle = _simulation.Statics
				.Add( new StaticDescription( rigidPose, typedIndex ) );

			Register( new CollidableReference( handle ), layer, mask, ownerId, kind );

			return new StaticHandle( handle.Value );
		}

		public void RemoveBody( BodyHandle handle )
		{
			CSPhysics.BodyHandle simulationHandle =
				new CSPhysics.BodyHandle( handle.Value );

			if ( _simulation.Bodies.BodyExists( simulationHandle ) )
			{
				CollidableMobility mobility = _simulation.Bodies[ simulationHandle ].Kinematic ? CollidableMobility.Kinematic : CollidableMobility.Dynamic;
				_simulation.Sensors.Removed( new CollidableReference( mobility, simulationHandle ) );
				_kinematics.Clear( simulationHandle );
				_controllers.Remove( handle );
				_surfaces.BodyRemoved( simulationHandle );
				_simulation.Continuous.SetBullet( simulationHandle, false );
				_removals = true;
				_simulation.Bodies.Remove( simulationHandle );
			}
		}

		/// <summary>
		/// Swaps a static's shape in place - a rebuilt SDF chunk - and wakes the sleeping bodies around its old and new
		/// bounds. The old shape stays: remove it with RemoveShape once nothing uses it.
		/// </summary>
		public void SetStaticShape( StaticHandle handle, ShapeHandle shape )
		{
			_simulation.Statics.SetShape(
				new CSPhysics.StaticHandle( handle.Value ),
				new TypedIndex { Packed = shape.Packed }
			);
			_simulation.Sensors.Invalidate();
		}

		public void RemoveStatic( StaticHandle handle )
		{
			CSPhysics.StaticHandle simulationHandle =
				new CSPhysics.StaticHandle( handle.Value );

			if ( _simulation.Statics.StaticExists( simulationHandle ) )
			{
				_simulation.Sensors.Removed( new CollidableReference( simulationHandle ) );
				_surfaces.Removed( simulationHandle );
				_removals = true;
				_simulation.Statics.Remove( simulationHandle );
			}
		}

		/// <summary>
		/// A surface chunk (an SDF mesh chunk, a static triangle mesh) was added or rebuilt: the dynamic bodies it closed
		/// over - inside the solid now - are pushed up out of it over the next steps (<see cref="CSPhysicsSurfacePushOut"/>).
		/// </summary>
		public void SurfaceChanged( StaticHandle chunk ) => _surfaces.Changed( new CSPhysics.StaticHandle( chunk.Value ) );

		/// <summary>Bodies being pushed up out of a surface that closed over them (diagnostics).</summary>
		public int BodiesRising => _surfaces.RisingCount;

		public bool BodyExists( BodyHandle handle ) =>
			_simulation.Bodies.BodyExists( new CSPhysics.BodyHandle( handle.Value ) );

		public PhysicsTransform GetBodyPose( BodyHandle handle )
		{
			BodyReference reference = _simulation
				.Bodies
				.GetBodyReference( new CSPhysics.BodyHandle( handle.Value ) );

			return new PhysicsTransform( reference.Pose.Position, reference.Pose.Orientation );
		}

		/// <summary>
		/// The next pose a kinematic body should reach, a step later (Box3D's b3Body_SetTargetTransform): it moves there
		/// with the velocity that takes it there, so what it meets is pushed. Targets sent faster or slower than the steps
		/// run are taken one a step (see <see cref="CSPhysicsKinematicTargets"/>). A teleport (<see cref="SetBodyPose"/>) drops them.
		/// </summary>
		public void SetKinematicTarget( BodyHandle handle, PhysicsTransform target ) =>
			_kinematics.Add( new CSPhysics.BodyHandle( handle.Value ), new RigidPose( target.Position, target.Orientation ) );

		/// <summary>Moves a body at once (a teleport): no velocity, and a kinematic body's targets are dropped.</summary>
		public void SetBodyPose( BodyHandle handle, PhysicsTransform pose )
		{
			_kinematics.Clear( new CSPhysics.BodyHandle( handle.Value ) );
			_controllers.Teleport( handle, pose.Position );
			BodyReference reference = _simulation
				.Bodies
				.GetBodyReference( new CSPhysics.BodyHandle( handle.Value ) );

			// a sleeping body that is moved wakes: asleep, its bounds in the broad phase stay where it fell asleep and
			// nothing would touch it at its new place
			if ( !reference.Awake && ( reference.Pose.Position != pose.Position || reference.Pose.Orientation != pose.Orientation ) )
			{
				reference.Awake = true;
			}
			reference.Pose.Position = pose.Position;
			reference.Pose.Orientation = pose.Orientation;
		}

		public void SetAwakeState( BodyHandle handle, bool isAwake )
		{
			BodyReference reference = _simulation
			   .Bodies
			   .GetBodyReference( new CSPhysics.BodyHandle( handle.Value ) );

			reference.Awake = isAwake;
		}

		public bool GetAwakeState( BodyHandle handle )
		{
			BodyReference reference = _simulation
			   .Bodies
			   .GetBodyReference( new CSPhysics.BodyHandle( handle.Value ) );

			return reference.Awake;
		}

		public Vector3 GetLinearVelocity( BodyHandle handle ) =>
			_simulation
			.Bodies
			.GetBodyReference( new CSPhysics.BodyHandle( handle.Value ) )
			.Velocity.Linear;

		public void SetLinearVelocity( BodyHandle handle, Vector3 velocity )
		{
			BodyReference reference = _simulation
				.Bodies
				.GetBodyReference( new CSPhysics.BodyHandle( handle.Value ) );

			// a velocity given to a sleeping body wakes it (asleep it would keep it and never move)
			if ( !reference.Awake && velocity != Vector3.Zero )
			{
				reference.Awake = true;
			}
			reference.Velocity.Linear = velocity;
		}

		public Vector3 GetAngularVelocity( BodyHandle handle ) =>
			_simulation
			.Bodies
			.GetBodyReference( new CSPhysics.BodyHandle( handle.Value ) )
			.Velocity.Angular;

		public void SetAngularVelocity( BodyHandle handle, Vector3 angularVelocity )
		{
			BodyReference reference = _simulation
				.Bodies
				.GetBodyReference( new CSPhysics.BodyHandle( handle.Value ) );

			if ( !reference.Awake && angularVelocity != Vector3.Zero )
			{
				reference.Awake = true;
			}
			reference.Velocity.Angular = angularVelocity;
		}

		public void ApplyImpulse(
			BodyHandle handle,
			Vector3 impulse,
			Vector3 worldOffsetFromCenterOfMass
		)
		{
			BodyReference reference = _simulation
				.Bodies
				.GetBodyReference( new CSPhysics.BodyHandle( handle.Value ) );

			reference.ApplyImpulse( impulse, worldOffsetFromCenterOfMass );
		}

		#endregion

		#region Characters moved in the step

		/// <summary>
		/// Makes a kinematic capsule body a character moved inside the step (<see cref="CSCharacterControllers"/>): each
		/// step its movement traits - the preset's, or <paramref name="traits"/> - turn its intent into a velocity, and
		/// the mover moves it. Called again, it changes the setup (a new preset rebuilds the traits).
		/// </summary>
		public void SetCharacterController( BodyHandle body, in CharacterSetup setup, IMovementTrait[]? traits = null ) =>
			_controllers.Set( body, GetBodyPose( body ).Position, setup, traits );

		public void RemoveCharacterController( BodyHandle body ) => _controllers.Remove( body );

		/// <summary>What the character wants; a jump is held until a step uses it.</summary>
		public void SetCharacterIntent( BodyHandle body, in CharacterIntent intent ) => _controllers.SetIntent( body, intent );

		public bool TryGetCharacterState( BodyHandle body, out CharacterState state ) => _controllers.TryGet( body, out state );

		/// <summary>Every character's state after the last step, 12 numbers each (see <see cref="CSCharacterControllers.Write"/>).</summary>
		public int WriteCharacterStates( Span<double> destination ) => _controllers.Write( destination );

		public int CharacterControllerCount => _controllers.Count;

		/// <summary>The velocity of the body an owner id belongs to (statics and unknown owners: none).</summary>
		internal bool TryGetOwnerVelocity( int ownerId, out Vector3 velocity )
		{
			if ( _ownerBodies.TryGetValue( ownerId, out BodyHandle body ) && BodyExists( body ) )
			{
				velocity = GetLinearVelocity( body );
				return true;
			}
			velocity = Vector3.Zero;
			return false;
		}

		#endregion

		#region Character movement (collide-and-slide)

		/// <summary>
		/// Moves a capsule from <paramref name="position"/> by <paramref name="velocity"/> * dt as Box3D's mover does
		/// (<see cref="CSPhysicsCharacterMover"/>): the planes of everything it touches are gathered and the move is solved
		/// against all of them at once - out of what it is inside, along the rest - then cast to stop at anything new;
		/// up to <see cref="CharacterMoveOptions.MaxSlideIterations"/> + 1 rounds. The velocity is clipped by the planes
		/// that pushed (no speed into a wall, none gained from getting out of one). Not moving up, it stays on a floor
		/// within <see cref="CharacterMoveOptions.FloorProbeDistance"/> below (down slopes and steps), and it pushes the
		/// dynamic bodies it walks into. The character's own body (<paramref name="self"/>) is ignored. Does not read or
		/// write the body's solver state; the caller owns the velocity and calls this once per tick.
		/// Pass <paramref name="zUp"/> for a Blender-basis world. The solver's upright capsule, floor probe,
		/// and returned normal use that world's vertical axis.
		/// </summary>
		public CharacterMoveResult MoveCharacter(
			BodyHandle self,
			Vector3 position,
			Vector3 velocity,
			float dt,
			float radius,
			float cylinderLength,
			uint layer,
			uint mask,
			CharacterMoveOptions options,
			bool? zUp = null
		)
		{
			Capsule capsule = new Capsule( radius, cylinderLength );
			bool useZ = zUp ?? _controllers.ZUp;
			Vector3 up = useZ ? Vector3.UnitZ : Vector3.UnitY;
			Quaternion orientation = CSCharacterControllers.UprightRotation( useZ );
			// exact: the fast cosine is 1.0045 at 0°, and no flat floor would be one
			float maxFloorDot = MathF.Cos( options.MaxFloorAngleDegrees * FMath.PI / 180f );
			Vector3 target = position + velocity * dt;
			int rounds = FMath.Max( 1, options.MaxSlideIterations + 1 );
			for ( int round = 0; round < rounds; round++ )
			{
				_mover.CollidePlanes( capsule, position, orientation, layer, mask, self );
				Vector3 delta = CSPhysicsCharacterMover.SolvePlanes( target - position, _mover.Planes, out _ );
				delta *= _mover.Cast( capsule, position, orientation, delta, layer, mask, self );
				position += delta;
				if ( delta.LengthSquared() < 1e-6f )
				{
					break;
				}
			}

			// where it ended: what it touches clips the velocity and tells the floor
			_mover.CollidePlanes( capsule, position, orientation, layer, mask, self );
			CSPhysicsCharacterMover.SolvePlanes( Vector3.Zero, _mover.Planes, out _ );
			bool grounded = false;
			Vector3 groundNormal = up;
			int groundOwnerId = 0;
			float floorGap = float.MaxValue;
			foreach ( FPhysicsCollisionPlane plane in _mover.Planes )
			{
				// a floor it stands on or hovers just above (offset = -gap)
				if ( Vector3.Dot( plane.Normal, up ) >= maxFloorDot && -plane.Offset <= options.FloorProbeDistance && -plane.Offset < floorGap )
				{
					floorGap = -plane.Offset;
					grounded = true;
					groundNormal = plane.Normal;
					groundOwnerId = _callbacks.GetData( plane.Other ).OwnerId;
				}
			}
			Vector3 finalVelocity = CSPhysicsCharacterMover.ClipVector( velocity, _mover.Planes );
			if ( grounded && Vector3.Dot( velocity, up ) <= 0 && floorGap > CSPhysicsCharacterMover.Slop )
			{
				// walking down a slope or off a step: down onto the floor (Box3D's pogo spring, stiff)
				position -= up * ( ( floorGap - CSPhysicsCharacterMover.Slop ) / Vector3.Dot( groundNormal, up ) );
			}
			if ( dt > 0 )
			{
				_mover.PushBodies( finalVelocity );
			}

			return new CharacterMoveResult(
				position,
				grounded,
				groundNormal,
				groundOwnerId,
				finalVelocity
			);
		}

		#endregion

		#region Projectiles

		/// <summary>
		/// Sweeps a sphere from <paramref name="position"/> by <paramref name="velocity"/> * dt and
		/// reports the first thing it touches, if anything - no tunneling regardless of speed,
		/// because the sweep itself is the movement rather than a discrete step-then-check. Does
		/// not modify any body state; the caller decides what to do with the result (move the
		/// node, destroy the projectile, etc).
		/// </summary>
		public ProjectileSweepResult SweepProjectile(
			BodyHandle self,
			Vector3 position,
			Vector3 velocity,
			float dt,
			float radius,
			uint layer,
			uint mask
		)
		{
			Sphere shape = new Sphere( radius );
			Vector3 displacement = velocity * dt;

			FPhysicsSweepHitHandler hitHandler = new FPhysicsSweepHitHandler( _callbacks, layer, mask, self );
			RigidPose pose = new RigidPose( position, Quaternion.Identity );
			BodyVelocity sweepVelocity = new BodyVelocity { Linear = displacement };
			_simulation.Sweep( shape, pose, sweepVelocity, 1f, _pool, ref hitHandler );

			if ( hitHandler.Hit )
			{
				Vector3 hitPosition = position + displacement * hitHandler.T;
				return new ProjectileSweepResult(
					true,
					hitPosition,
					hitHandler.Point,
					hitHandler.Normal,
					hitHandler.HitOwnerId
				);
			}

			return new ProjectileSweepResult( false, position + displacement, default, WorldUp, 0 );
		}

		#endregion

		#region Generic queries

		/// <summary>
		/// Sweeps a sphere from <paramref name="origin"/> towards <paramref name="direction"/> (need
		/// not be normalized) up to <paramref name="maxDistance"/> and reports the first thing it
		/// touches, if anything. Unlike <see cref="MoveCharacter"/> and <see cref="SweepProjectile"/>,
		/// this isn't tied to any registered body - it's a one-off query, e.g. for a camera boom /
		/// SpringArm-style collision check. Pass <paramref name="exclude"/> to ignore a specific
		/// body (typically whatever the boom is attached to, so it doesn't immediately hit itself).
		/// </summary>
		public ShapeCastResult SweepSphereCast(
			Vector3 origin,
			Vector3 direction,
			float maxDistance,
			float radius,
			uint layer,
			uint mask,
			BodyHandle? exclude = null
		)
		{
			if ( maxDistance <= 0f || direction.LengthSq() < 1e-12f )
			{
				return new ShapeCastResult( false, origin, default, WorldUp, 0f, 0 );
			}

			Vector3 displacement = direction.FastNormalized() * maxDistance;

			Sphere shape = new Sphere( radius );
			FPhysicsSweepHitHandler hitHandler = new FPhysicsSweepHitHandler( _callbacks, layer, mask, exclude );
			RigidPose pose = new RigidPose( origin, Quaternion.Identity );
			BodyVelocity sweepVelocity = new BodyVelocity { Linear = displacement };
			_simulation.Sweep( shape, pose, sweepVelocity, 1f, _pool, ref hitHandler );

			if ( hitHandler.Hit )
			{
				float distance = maxDistance * hitHandler.T;
				Vector3 stopPosition = origin + displacement * hitHandler.T;
				return new ShapeCastResult(
					true,
					stopPosition,
					hitHandler.Point,
					hitHandler.Normal,
					distance,
					hitHandler.HitOwnerId
				);
			}

			return new ShapeCastResult(
				false,
				origin + displacement,
				default,
				WorldUp,
				maxDistance, 0
			);
		}

		#endregion
	}
}
