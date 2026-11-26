// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Numerics;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.JavaScript;
using System.Runtime.Versioning;

namespace Physics.Wasm
{
	/// <summary>
	/// The entire JS-facing surface of the physics simulation. Mirrors
	/// <see cref="PhysicsWorld"/>'s own "opaque handles + primitives only" design one level
	/// further out: every handle here is a plain <c>int</c> id minted by this class (never a
	/// raw CSPhysics or Physics handle value), and every shape/pose parameter is
	/// individual doubles rather than a struct, because that's what the built-in JSExport
	/// marshaler understands without any custom interop glue. Variable-length data (point clouds,
	/// triangle soups) crosses as a flat <c>double[]</c> [x0,y0,z0,x1,y1,z1,...] marked with
	/// <see cref="JSMarshalAsAttribute{T}"/>, and every multi-value result comes back as a flat
	/// <c>double[]</c> whose layout is documented on the method.
	///
	/// The whole <see cref="PhysicsWorld"/> API is exposed here - there is deliberately nothing left that
	/// only the desktop (Godot) build can call. TypeScript mirrors this surface 1:1 in
	/// PhysicsBridgeContract.ts, and everything above it (command batching, entity ids,
	/// character carry, snapshots) lives in TypeScript - this file stays a thin marshalling layer.
	///
	/// Intended caller: PhysicsWorker.ts, once per fixed-timestep tick:
	///   const packed = PhysicsBridge.Step(dt);               // Float64 stride StepStride (14) per body
	///   const events = PhysicsBridge.GetLastOverlapEvents(); // Int32 stride 3 per event
	/// </summary>
	public static partial class PhysicsBridge
	{
		/// <summary>Doubles per body in <see cref="Step"/>'s result: [bodyId, pos(3), quat(4), linearVelocity(3), angularVelocity(3)].</summary>
		public const int StepStride = 14;

		private static PhysicsWorld? _world;

		/// <summary>Threads a multithreaded world (the native build) steps on; 0: all the processor's but one.</summary>
		public static int ThreadCount { get; set; }

		private static readonly Dictionary<int, ShapeHandle> _shapes = new();
		private static readonly Dictionary<int, BodyHandle> _bodies = new();
		private static readonly Dictionary<int, StaticHandle> _statics = new();

		private static int _nextShapeId = 1;
		private static int _nextBodyId = 1;
		private static int _nextStaticId = 1;

		// The bridge id of each body, indexed by its handle's value (0: none): Step lists the awake bodies by handle, and an
		// array lookup is what 2000 bodies a step can afford in the wasm build (a dictionary of handles was a tenth of it).
		private static int[] _bodyIds = new int[ 256 ];

		// Step's results live in these and go to JS as views of their memory (JSType.MemoryView): no per-element marshalling,
		// and nothing allocated per step once they are large enough. JS copies a view out (slice) and disposes it.
		private static double[] _snapshot = new double[ StepStride * 64 ];
		private static int[] _events = new int[ 3 * 64 ];
		private static int _eventCount;

		// An SDF chunk's bytes, written by JS through ChunkBuffer's view.
		private static byte[] _chunk = new byte[ 64 * 1024 ];

		#region World lifecycle

		/// <summary>
		/// Creates the simulation, replacing (and disposing) any existing world. Resets every shape/body/static id
		/// counter, so ids handed out by a previous world must not be reused.
		/// </summary>
		/// <param name="gravityX">Gravity X, m/s².</param>
		/// <param name="gravityY">Gravity Y, m/s².</param>
		/// <param name="gravityZ">Gravity Z, m/s².</param>
		/// <param name="velocityIterations">Solver velocity iterations per substep.</param>
		/// <param name="substeps">Solver substeps per <see cref="Step"/>.</param>
		/// <param name="useMultithreading">Ignored: the wasm build is single-threaded and always passes false.</param>
		/// <param name="frictionCoefficient">Default contact friction.</param>
		/// <param name="maximumRecoveryVelocity">Cap on the velocity used to push penetrating bodies apart.</param>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static void CreateWorld(
			double gravityX, double gravityY, double gravityZ,
			int velocityIterations,
			int substeps,
			bool useMultithreading,
			double frictionCoefficient,
			double maximumRecoveryVelocity
		)
			=> CreateWorldCoreInternal( gravityX, gravityY, gravityZ, velocityIterations, substeps, useMultithreading,
				frictionCoefficient, maximumRecoveryVelocity, zUp: false );

		/// <summary>Creates a world whose commands and snapshots use Blender coordinates.</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static void CreateWorldZUp(
			double gravityX, double gravityY, double gravityZ,
			int velocityIterations, int substeps, bool useMultithreading,
			double frictionCoefficient, double maximumRecoveryVelocity
		)
			=> CreateWorldCoreInternal( gravityX, gravityY, gravityZ, velocityIterations, substeps, useMultithreading,
				frictionCoefficient, maximumRecoveryVelocity, zUp: true );

		private static void CreateWorldCoreInternal(
			double gravityX, double gravityY, double gravityZ,
			int velocityIterations, int substeps, bool useMultithreading,
			double frictionCoefficient, double maximumRecoveryVelocity, bool zUp
		)
		{
			_world?.Dispose();

			// See Bridge.csproj's WasmEnableThreads note: the browser build only ever runs on one thread, so
			// useMultithreading is forced off there; the native one (Modules/Physics/Native) steps on ThreadCount threads.
			PhysicsWorldSettings settings = new PhysicsWorldSettings(
				new Vector3( (float)gravityX, (float)gravityY, (float)gravityZ ),
				velocityIterations,
				substeps,
				useMultithreading: useMultithreading && !OperatingSystem.IsBrowser(),
				frictionCoefficient: (float)frictionCoefficient,
				maximumRecoveryVelocity: (float)maximumRecoveryVelocity,
				threadCount: ThreadCount,
				zUp: zUp
			);

			_world = new PhysicsWorld( settings );
			_shapes.Clear();
			_bodies.Clear();
			Array.Clear( _bodyIds );
			_statics.Clear();
			_nextShapeId = 1;
			_nextBodyId = 1;
			_nextStaticId = 1;
			_eventCount = 0;
		}

		/// <summary>Disposes the world. Every other method except <see cref="CreateWorld"/> throws until a new one is created.</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static void DestroyWorld()
		{
			_world?.Dispose();
			_world = null;
		}

		#endregion

		#region Shapes

		/// <summary>Registers a box shape with full extents (not half extents) and returns its shape id.</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static int AddBoxShape( double sizeX, double sizeY, double sizeZ )
		{
			int id = _nextShapeId++;
			_shapes[ id ] = World.AddBoxShape( new Vector3( (float)sizeX, (float)sizeY, (float)sizeZ ) );
			return id;
		}

		/// <summary>Registers a sphere shape and returns its shape id.</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static int AddSphereShape( double radius )
		{
			int id = _nextShapeId++;
			_shapes[ id ] = World.AddSphereShape( (float)radius );
			return id;
		}

		/// <summary><paramref name="cylinderLength"/> is the straight segment only, not the total capped length - matches PhysicsWorld.AddCapsuleShape.</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static int AddCapsuleShape( double radius, double cylinderLength )
		{
			int id = _nextShapeId++;
			_shapes[ id ] = World.AddCapsuleShape( (float)radius, (float)cylinderLength );
			return id;
		}

		/// <summary>Registers a cylinder shape (<paramref name="height"/> is the full length along local Y) and returns its shape id.</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static int AddCylinderShape( double radius, double height )
		{
			int id = _nextShapeId++;
			_shapes[ id ] = World.AddCylinderShape( (float)radius, (float)height );
			return id;
		}

		/// <summary>
		/// Builds a convex hull from a flat point cloud [x0,y0,z0,x1,...]. Returns
		/// [shapeId, centroidOffsetX, centroidOffsetY, centroidOffsetZ]: CSPhysics re-centres the hull on its own centroid, and
		/// the offset (in the input points' local space) must be added - rotated by the body's orientation - to the
		/// source origin when building the pose, or the hull appears shifted. PhysicsWorld.ts does that for you.
		/// </summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		[return: JSMarshalAs<JSType.Array<JSType.Number>>]
		public static double[] AddConvexHullShape(
			[JSMarshalAs<JSType.Array<JSType.Number>>] double[] points,
			double mass
		)
		{
			Vector3[] vectors = ToVectors( points );
			ShapeHandle handle = World.AddConvexHullShape( vectors, (float)mass, out Vector3 centroidOffset );

			int id = _nextShapeId++;
			_shapes[ id ] = handle;
			return new double[] { id, centroidOffset.X, centroidOffset.Y, centroidOffset.Z };
		}

		/// <summary>
		/// Builds a static, BVH-accelerated triangle mesh from a flat triangle soup (vertex count must be a multiple of 3,
		/// i.e. the array length a multiple of 9). Static-only - never pass the resulting shape to AddDynamicBody.
		/// </summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static int AddTriangleMeshShape(
			[JSMarshalAs<JSType.Array<JSType.Number>>] double[] triangleVertices,
			double scaleX, double scaleY, double scaleZ
		)
		{
			Vector3[] vectors = ToVectors( triangleVertices );
			ShapeHandle handle = World.AddTriangleMeshShape( vectors, new Vector3( (float)scaleX, (float)scaleY, (float)scaleZ ) );

			int id = _nextShapeId++;
			_shapes[ id ] = handle;
			return id;
		}

		/// <summary>
		/// The buffer an SDF mesh chunk is written into before AddIndexedMeshShape, as a view of its memory: JS copies
		/// the chunk's bytes in (the view's set) and disposes the view - nothing marshalled per number. The buffer only
		/// grows, so rebuilding chunks stops allocating.
		/// </summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		[return: JSMarshalAs<JSType.MemoryView>]
		public static ArraySegment<byte> ChunkBuffer( int bytes )
		{
			Grow( ref _chunk, bytes );
			return new ArraySegment<byte>( _chunk, 0, bytes );
		}

		/// <summary>
		/// Builds a static triangle mesh shape from the SDF mesh chunk in ChunkBuffer: `positionBytes` of float positions,
		/// then `indexBytes` of 16-bit indices (counter-clockwise seen from outside). Returns the shape id, or 0 when the
		/// chunk has no triangle with area.
		/// </summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static int AddIndexedMeshShape( int positionBytes, int indexBytes )
		{
			ReadOnlySpan<byte> chunk = _chunk;

			if ( !World.TryAddIndexedMeshShape(
				MemoryMarshal.Cast<byte, float>( chunk.Slice( 0, positionBytes ) ),
				MemoryMarshal.Cast<byte, ushort>( chunk.Slice( positionBytes, indexBytes ) ),
				Vector3.One,
				out ShapeHandle handle
			) )
			{
				return 0;
			}

			int id = _nextShapeId++;
			_shapes[ id ] = handle;
			return id;
		}

		/// <summary>Removes a shape no static or body uses any more, freeing its memory. Unknown ids are ignored.</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static void RemoveShape( int shapeId )
		{
			if ( _shapes.Remove( shapeId, out ShapeHandle handle ) )
			{
				World.RemoveShape( handle );
			}
		}

		#endregion

		#region Bodies & statics

		/// <summary>Adds a dynamic body and returns its body id.</summary>
		/// <param name="shapeId">Id returned by one of the Add*Shape methods.</param>
		/// <param name="posX">Initial position X.</param>
		/// <param name="posY">Initial position Y.</param>
		/// <param name="posZ">Initial position Z.</param>
		/// <param name="quatX">Initial orientation quaternion X.</param>
		/// <param name="quatY">Initial orientation quaternion Y.</param>
		/// <param name="quatZ">Initial orientation quaternion Z.</param>
		/// <param name="quatW">Initial orientation quaternion W.</param>
		/// <param name="mass">Mass, kg.</param>
		/// <param name="layer">Collision layer bits this body belongs to.</param>
		/// <param name="mask">Collision layer bits this body collides with.</param>
		/// <param name="ownerId">Gameplay id reported back in overlap events and sweep hits.</param>
		/// <param name="kind">PhysicsObjectKind as int: 0 Solid, 1 Character, 2 Trigger, 3 Projectile.</param>
		/// <param name="continuousDetection">Enables continuous collision detection for fast bodies.</param>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static int AddDynamicBody(
			int shapeId,
			double posX, double posY, double posZ,
			double quatX, double quatY, double quatZ, double quatW,
			double mass,
			int layer, int mask, int ownerId,
			int kind,
			bool continuousDetection
		)
		{
			PhysicsTransform pose = MakeTransformInternal( posX, posY, posZ, quatX, quatY, quatZ, quatW );
			BodyHandle handle = World.AddDynamicBody(
				pose, _shapes[ shapeId ], (float)mass, (uint)layer, (uint)mask, ownerId,
				(PhysicsObjectKind)kind, continuousDetection
			);

			int id = _nextBodyId++;
			_bodies[ id ] = handle;
			GrowKeeping( ref _bodyIds, handle.Value + 1 );
			_bodyIds[ handle.Value ] = id;
			return id;
		}

		/// <summary>Adds a kinematic body (infinite mass, moved only by velocity/pose) and returns its body id.</summary>
		/// <param name="shapeId">Id returned by one of the Add*Shape methods.</param>
		/// <param name="posX">Initial position X.</param>
		/// <param name="posY">Initial position Y.</param>
		/// <param name="posZ">Initial position Z.</param>
		/// <param name="quatX">Initial orientation quaternion X.</param>
		/// <param name="quatY">Initial orientation quaternion Y.</param>
		/// <param name="quatZ">Initial orientation quaternion Z.</param>
		/// <param name="quatW">Initial orientation quaternion W.</param>
		/// <param name="layer">Collision layer bits this body belongs to.</param>
		/// <param name="mask">Collision layer bits this body collides with.</param>
		/// <param name="ownerId">Gameplay id reported back in overlap events and sweep hits.</param>
		/// <param name="kind">PhysicsObjectKind as int: 0 Solid, 1 Character, 2 Trigger, 3 Projectile.</param>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static int AddKinematicBody(
			int shapeId,
			double posX, double posY, double posZ,
			double quatX, double quatY, double quatZ, double quatW,
			int layer, int mask, int ownerId,
			int kind
		)
		{
			PhysicsTransform pose = MakeTransformInternal( posX, posY, posZ, quatX, quatY, quatZ, quatW );
			BodyHandle handle = World.AddKinematicBody(
				pose, _shapes[ shapeId ], (uint)layer, (uint)mask, ownerId, (PhysicsObjectKind)kind
			);

			int id = _nextBodyId++;
			_bodies[ id ] = handle;
			GrowKeeping( ref _bodyIds, handle.Value + 1 );
			_bodyIds[ handle.Value ] = id;
			return id;
		}

		/// <summary>Adds a static collidable and returns its static id (a separate id space from body ids).</summary>
		/// <param name="shapeId">Id returned by one of the Add*Shape methods.</param>
		/// <param name="posX">Initial position X.</param>
		/// <param name="posY">Initial position Y.</param>
		/// <param name="posZ">Initial position Z.</param>
		/// <param name="quatX">Initial orientation quaternion X.</param>
		/// <param name="quatY">Initial orientation quaternion Y.</param>
		/// <param name="quatZ">Initial orientation quaternion Z.</param>
		/// <param name="quatW">Initial orientation quaternion W.</param>
		/// <param name="layer">Collision layer bits this body belongs to.</param>
		/// <param name="mask">Collision layer bits this body collides with.</param>
		/// <param name="ownerId">Gameplay id reported back in overlap events and sweep hits.</param>
		/// <param name="kind">PhysicsObjectKind as int: pass 2 (Trigger) for non-solid static sensor volumes.</param>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static int AddStaticBody(
			int shapeId,
			double posX, double posY, double posZ,
			double quatX, double quatY, double quatZ, double quatW,
			int layer, int mask, int ownerId,
			int kind
		)
		{
			PhysicsTransform pose = MakeTransformInternal( posX, posY, posZ, quatX, quatY, quatZ, quatW );
			StaticHandle handle = World.AddStatic( pose, _shapes[ shapeId ], (uint)layer, (uint)mask, ownerId, (PhysicsObjectKind)kind );

			int id = _nextStaticId++;
			_statics[ id ] = handle;
			return id;
		}

		/// <summary>Removes a dynamic or kinematic body. Unknown ids are ignored.</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static void RemoveBody( int bodyId )
		{
			if ( _bodies.Remove( bodyId, out BodyHandle handle ) )
			{
				_bodyIds[ handle.Value ] = 0;
				World.RemoveBody( handle );
			}
		}

		/// <summary>An SDF chunk was added or rebuilt: the bodies it closed over rise out of it (PhysicsWorld.SurfaceChanged).</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static void SurfaceChanged( int staticId ) => World.SurfaceChanged( _statics[ staticId ] );

		/// <summary>
		/// Swaps a static's shape in place (a rebuilt SDF chunk), waking the sleeping bodies around it. Unknown ids are
		/// ignored. The old shape stays: RemoveShape it afterwards.
		/// </summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static void SetStaticShape( int staticId, int shapeId )
		{
			if ( _statics.TryGetValue( staticId, out StaticHandle handle ) && _shapes.TryGetValue( shapeId, out ShapeHandle shape ) )
			{
				World.SetStaticShape( handle, shape );
			}
		}

		/// <summary>Removes a static. Unknown ids are ignored.</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static void RemoveStatic( int staticId )
		{
			if ( _statics.Remove( staticId, out StaticHandle handle ) )
			{
				World.RemoveStatic( handle );
			}
		}

		/// <summary>True if the id is registered and the body still exists in the simulation.</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static bool BodyExists( int bodyId ) =>
			_bodies.TryGetValue( bodyId, out BodyHandle handle ) && World.BodyExists( handle );

		/// <summary>Returns [posX, posY, posZ, quatX, quatY, quatZ, quatW].</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		[return: JSMarshalAs<JSType.Array<JSType.Number>>]
		public static double[] GetBodyPose( int bodyId )
		{
			PhysicsTransform pose = World.GetBodyPose( _bodies[ bodyId ] );
			return new double[]
			{
				pose.Position.X, pose.Position.Y, pose.Position.Z,
				pose.Orientation.X, pose.Orientation.Y, pose.Orientation.Z, pose.Orientation.W,
			};
		}

		/// <summary>Teleports a body to the given position and orientation.</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static void SetBodyPose(
			int bodyId,
			double posX, double posY, double posZ,
			double quatX, double quatY, double quatZ, double quatW
		)
		{
			World.SetBodyPose( _bodies[ bodyId ], MakeTransformInternal( posX, posY, posZ, quatX, quatY, quatZ, quatW ) );
		}

		/// <summary>
		/// The next pose a kinematic body should reach, a step later: it moves there with the velocity that takes it
		/// there, pushing what it meets (targets are taken one a step).
		/// </summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static void SetKinematicTarget(
			int bodyId,
			double posX, double posY, double posZ,
			double quatX, double quatY, double quatZ, double quatW
		)
		{
			World.SetKinematicTarget( _bodies[ bodyId ], MakeTransformInternal( posX, posY, posZ, quatX, quatY, quatZ, quatW ) );
		}

		/// <summary>Continuous collision after the solver on or off (on by default; off only to measure its cost).</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static void SetContinuousCollision( bool enabled ) => World.ContinuousCollision = enabled;

		/// <summary>Bodies the last step's continuous pass found fast.</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static int GetContinuousFastBodies() => World.ContinuousFastBodies;

		/// <summary>
		/// Where the last step's time went, in milliseconds: sleep, bounding boxes, broad phase, collisions, flush, solve, continuous,
		/// optimize, before the timestep (characters, kinematics), after it (contacts, sensors). A view: copy it out.
		/// </summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		[return: JSMarshalAs<JSType.MemoryView>]
		public static ArraySegment<double> GetStepPhases()
		{
			World.StepPhaseMilliseconds.CopyTo( _phases );
			return new ArraySegment<double>( _phases );
		}

		private static readonly double[] _phases = new double[ CSPhysics.StepTimings.PhaseCount ];

		/// <summary>Wakes the body (and its island) up or puts it to sleep.</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static void SetAwakeState( int bodyId, bool isAwake ) =>
			World.SetAwakeState( _bodies[ bodyId ], isAwake );

		/// <summary>True if the body is in the active (awake) set.</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static bool GetAwakeState( int bodyId ) =>
			World.GetAwakeState( _bodies[ bodyId ] );

		/// <summary>Returns [x, y, z].</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		[return: JSMarshalAs<JSType.Array<JSType.Number>>]
		public static double[] GetLinearVelocity( int bodyId )
		{
			Vector3 velocity = World.GetLinearVelocity( _bodies[ bodyId ] );
			return new double[] { velocity.X, velocity.Y, velocity.Z };
		}

		/// <summary>Sets the linear velocity, m/s.</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static void SetLinearVelocity( int bodyId, double x, double y, double z ) =>
			World.SetLinearVelocity( _bodies[ bodyId ], new Vector3( (float)x, (float)y, (float)z ) );

		/// <summary>Returns [x, y, z].</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		[return: JSMarshalAs<JSType.Array<JSType.Number>>]
		public static double[] GetAngularVelocity( int bodyId )
		{
			Vector3 velocity = World.GetAngularVelocity( _bodies[ bodyId ] );
			return new double[] { velocity.X, velocity.Y, velocity.Z };
		}

		/// <summary>Sets the angular velocity, rad/s.</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static void SetAngularVelocity( int bodyId, double x, double y, double z ) =>
			World.SetAngularVelocity( _bodies[ bodyId ], new Vector3( (float)x, (float)y, (float)z ) );

		/// <summary>Applies an impulse at an offset from the body's center of mass (world-space offset, not a world position).</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static void ApplyImpulse(
			int bodyId,
			double impulseX, double impulseY, double impulseZ,
			double offsetX, double offsetY, double offsetZ
		)
		{
			World.ApplyImpulse(
				_bodies[ bodyId ],
				new Vector3( (float)impulseX, (float)impulseY, (float)impulseZ ),
				new Vector3( (float)offsetX, (float)offsetY, (float)offsetZ )
			);
		}

		#endregion

		#region Character movement & sweeps

		/// <summary>
		/// One collide-and-slide move of a kinematic capsule. Purely geometric - the caller owns position/velocity and
		/// calls this once per tick (see CharacterSimulation in PhysicsWorld.ts, which also does the moving-platform carry).
		/// Returns [posX, posY, posZ, isOnFloor(0/1), floorNormalX, floorNormalY, floorNormalZ,
		/// groundOwnerId, velX, velY, velZ] - one CharacterMoveResult flattened to 11 doubles.
		/// </summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		[return: JSMarshalAs<JSType.Array<JSType.Number>>]
		public static double[] MoveCharacter(
			int selfBodyId,
			double posX, double posY, double posZ,
			double velX, double velY, double velZ,
			double dt,
			double radius, double cylinderLength,
			int layer, int mask,
			int maxSlideIterations,
			double skinWidth,
			double maxFloorAngleDegrees,
			double floorProbeDistance
		)
		{
			CharacterMoveOptions options = new CharacterMoveOptions(
				maxSlideIterations,
				(float)skinWidth,
				(float)maxFloorAngleDegrees,
				(float)floorProbeDistance
			);

			CharacterMoveResult result = World.MoveCharacter(
				_bodies[ selfBodyId ],
				new Vector3( (float)posX, (float)posY, (float)posZ ),
				new Vector3( (float)velX, (float)velY, (float)velZ ),
				(float)dt,
				(float)radius, (float)cylinderLength,
				(uint)layer, (uint)mask,
				options
			);

			return new double[]
			{
				result.Position.X, result.Position.Y, result.Position.Z,
				result.IsOnFloor ? 1 : 0,
				result.FloorNormal.X, result.FloorNormal.Y, result.FloorNormal.Z,
				result.GroundOwnerId,
				result.Velocity.X, result.Velocity.Y, result.Velocity.Z,
			};
		}

		/// <summary>
		/// Makes a kinematic capsule body a character moved inside the step: its preset's traits (MovementPreset, not
		/// Custom) turn its intent into a velocity each step, then the mover moves it. Called again, it changes the setup.
		/// </summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static void SetCharacterController(
			int bodyId,
			double radius, double cylinderLength,
			int layer, int mask,
			int maxSlideIterations,
			double skinWidth,
			double maxFloorAngleDegrees,
			double floorProbeDistance,
			int preset,
			double groundAcceleration, double maxSpeed, double groundFriction,
			double airAcceleration, double airMaxSpeed, double airControl,
			double jumpHeight, double jumpBufferTime, double coyoteTime,
			double doom3JumpHeightInches
		)
		{
			CharacterSetup setup = new CharacterSetup
			{
				Radius = (float)radius,
				CylinderLength = (float)cylinderLength,
				Layer = (uint)layer,
				Mask = (uint)mask,
				Options = new CharacterMoveOptions( maxSlideIterations, (float)skinWidth, (float)maxFloorAngleDegrees, (float)floorProbeDistance ),
				Preset = (MovementPreset)preset,
				Profile = new MovementProfile
				{
					GroundAcceleration = (float)groundAcceleration,
					MaxSpeed = (float)maxSpeed,
					GroundFriction = (float)groundFriction,
					AirAcceleration = (float)airAcceleration,
					AirMaxSpeed = (float)airMaxSpeed,
					AirControl = (float)airControl,
					JumpHeight = (float)jumpHeight,
					JumpBufferTime = (float)jumpBufferTime,
					CoyoteTime = (float)coyoteTime,
				},
				Doom3JumpHeightInches = (float)doom3JumpHeightInches,
			};
			World.SetCharacterController( _bodies[ bodyId ], setup );
		}

		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static void RemoveCharacterController( int bodyId ) => World.RemoveCharacterController( _bodies[ bodyId ] );

		/// <summary>
		/// What the character wants; a jump is held until a step uses it. With <paramref name="setVelocity"/> the next step
		/// starts from that velocity (a script set it: a launch pad, a knock-back).
		/// </summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static void SetCharacterIntent( int bodyId, double wishX, double wishY, double wishZ, bool jump, bool noclip, double noclipSpeed,
			bool setVelocity, double velocityX, double velocityY, double velocityZ ) =>
			World.SetCharacterIntent( _bodies[ bodyId ], new CharacterIntent
			{
				Wish = new Vector3( (float)wishX, (float)wishY, (float)wishZ ),
				Jump = jump,
				Noclip = noclip,
				NoclipSpeed = (float)noclipSpeed,
				SetVelocity = setVelocity,
				Velocity = new Vector3( (float)velocityX, (float)velocityY, (float)velocityZ ),
			} );

		/// <summary>
		/// The controlled characters after the last Step as a view (copy it out, then dispose it), 12 numbers each:
		/// [bodyId, position(3), velocity(3), onFloor(0/1), floorNormal(3), groundOwnerId].
		/// </summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		[return: JSMarshalAs<JSType.MemoryView>]
		public static ArraySegment<double> GetCharacterStates()
		{
			Grow( ref _characterStates, World.CharacterControllerCount * 12 );
			int count = World.WriteCharacterStates( _characterStates );
			for ( int i = 0; i < count; i++ )
			{
				// the physics' body handle -> the bridge's body id
				_characterStates[ i * 12 ] = _bodyIds[ (int)_characterStates[ i * 12 ] ];
			}
			return new ArraySegment<double>( _characterStates, 0, count * 12 );
		}

		private static double[] _characterStates = Array.Empty<double>();

		/// <summary>Doubles in <see cref="QueryResult"/>.</summary>
		public const int QueryResultLength = 12;

		/// <summary>
		/// The answer of the last query (a sweep), read by JS in place: pinned, so its address
		/// (<see cref="QueryResultAddress"/>) never changes and nothing is made or marshalled per query.
		/// </summary>
		public static readonly double[] QueryResult = GC.AllocateArray<double>( QueryResultLength, pinned: true );

		/// <summary>Where <see cref="QueryResult"/> is in the module's memory (bytes).</summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static unsafe int QueryResultAddress()
		{
			fixed ( double* start = QueryResult )
			{
				return (int)(nint)start;
			}
		}

		/// <summary>
		/// Sweeps a sphere by velocity * dt and reports the first thing it touches (no tunnelling at any speed).
		/// Does not move any body. Writes [hit(0/1), posX, posY, posZ, pointX, pointY, pointZ,
		/// normalX, normalY, normalZ, hitOwnerId] into <see cref="QueryResult"/>.
		/// </summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static void SweepProjectile(
			int selfBodyId,
			double posX, double posY, double posZ,
			double velX, double velY, double velZ,
			double dt,
			double radius,
			int layer, int mask
		)
		{
			ProjectileSweepResult result = World.SweepProjectile(
				_bodies[ selfBodyId ],
				new Vector3( (float)posX, (float)posY, (float)posZ ),
				new Vector3( (float)velX, (float)velY, (float)velZ ),
				(float)dt,
				(float)radius,
				(uint)layer, (uint)mask
			);

			WriteHitInternal( result.Hit, result.Position, result.Point, result.Normal );
			QueryResult[ 10 ] = result.HitOwnerId;
			QueryResult[ 11 ] = 0;
		}

		/// <summary>The start both sweeps share: [hit, position, point, normal].</summary>
		private static void WriteHitInternal( bool hit, Vector3 position, Vector3 point, Vector3 normal )
		{
			double[] r = QueryResult;
			r[ 0 ] = hit ? 1 : 0;
			r[ 1 ] = position.X;
			r[ 2 ] = position.Y;
			r[ 3 ] = position.Z;
			r[ 4 ] = point.X;
			r[ 5 ] = point.Y;
			r[ 6 ] = point.Z;
			r[ 7 ] = normal.X;
			r[ 8 ] = normal.Y;
			r[ 9 ] = normal.Z;
		}

		/// <summary>
		/// One-off sphere sweep, not tied to any registered body (camera booms, ground probes...).
		/// <paramref name="excludeBodyId"/> 0 means "exclude nothing" (body ids start at 1).
		/// Writes [hit(0/1), posX, posY, posZ, pointX, pointY, pointZ, normalX, normalY, normalZ, distance, hitOwnerId]
		/// into <see cref="QueryResult"/>.
		/// </summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		public static void SweepSphereCast(
			double originX, double originY, double originZ,
			double dirX, double dirY, double dirZ,
			double maxDistance,
			double radius,
			int layer, int mask,
			int excludeBodyId
		)
		{
			BodyHandle? exclude = excludeBodyId != 0 && _bodies.TryGetValue( excludeBodyId, out BodyHandle handle )
				? handle
				: null;

			ShapeCastResult result = World.SweepSphereCast(
				new Vector3( (float)originX, (float)originY, (float)originZ ),
				new Vector3( (float)dirX, (float)dirY, (float)dirZ ),
				(float)maxDistance,
				(float)radius,
				(uint)layer, (uint)mask,
				exclude
			);

			WriteHitInternal( result.Hit, result.Position, result.Point, result.Normal );
			QueryResult[ 10 ] = result.Distance;
			QueryResult[ 11 ] = result.HitOwnerId;
		}

		#endregion

		#region Stepping

		/// <summary>
		/// Advances the simulation and returns the state of every body that moved, as a view of a flat buffer:
		/// [bodyId, posX, posY, posZ, quatX, quatY, quatZ, quatW, linVelX, linVelY, linVelZ, angVelX, angVelY, angVelZ]
		/// (<see cref="StepStride"/> doubles) per awake body, in no particular order. Sleeping bodies don't move and are
		/// not listed: their last state stands. The view is valid until the next Step; JS copies it out (slice) and
		/// disposes it. Read GetLastOverlapEvents() right after for this step's enter and exit events.
		/// </summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		[return: JSMarshalAs<JSType.MemoryView>]
		public static ArraySegment<double> Step( double dt )
		{
			ReadOnlySpan<OverlapEvent> events = World.Step( (float)dt );
			Grow( ref _events, events.Length * 3 );
			_eventCount = 0;
			foreach ( OverlapEvent overlapEvent in events )
			{
				_events[ _eventCount++ ] = overlapEvent.OwnerIdA;
				_events[ _eventCount++ ] = overlapEvent.OwnerIdB;
				_events[ _eventCount++ ] = overlapEvent.Entered ? 1 : 0;
			}

			Grow( ref _snapshot, World.ActiveBodies.Count * StepStride );
			int i = World.WriteActiveBodies( _snapshot, _bodyIds );
			return new ArraySegment<double>( _snapshot, 0, i );
		}

		/// <summary>
		/// The most recent Step's events as a view (copy it out, then dispose it): [ownerIdA, ownerIdB, entered(0/1)] per
		/// event. Solid contacts that began or ended, and bodies that entered or left a trigger (the trigger is ownerIdA).
		/// </summary>
		[SupportedOSPlatform( "browser" )]
		[JSExport]
		[return: JSMarshalAs<JSType.MemoryView>]
		public static ArraySegment<int> GetLastOverlapEvents() => new ArraySegment<int>( _events, 0, _eventCount );

		/// <summary>
		/// Makes room for `length` items; a buffer only grows (doubling), so steps stop allocating. What it held is
		/// dropped: for scratch buffers, rewritten before they are read.
		/// </summary>
		private static void Grow<T>( ref T[] buffer, int length )
		{
			if ( length > buffer.Length )
			{
				buffer = new T[ Math.Max( length, buffer.Length * 2 ) ];
			}
		}

		/// <summary>
		/// Grow for a table (the ids by handle): what it holds is kept. Grow dropped it - every body added before the
		/// table grew past 256, 512, 1024... went missing from the steps' snapshots and hung where it was spawned.
		/// </summary>
		private static void GrowKeeping<T>( ref T[] buffer, int length )
		{
			if ( length > buffer.Length )
			{
				Array.Resize( ref buffer, Math.Max( length, buffer.Length * 2 ) );
			}
		}

		#endregion

		#region Helpers

		private static PhysicsWorld World =>
			_world ?? throw new InvalidOperationException(
				"PhysicsBridge.CreateWorld must be called before any other PhysicsBridge method." );

		private static PhysicsTransform MakeTransformInternal(
			double posX, double posY, double posZ,
			double quatX, double quatY, double quatZ, double quatW
		) => new PhysicsTransform(
			new Vector3( (float)posX, (float)posY, (float)posZ ),
			new Quaternion( (float)quatX, (float)quatY, (float)quatZ, (float)quatW )
		);

		/// <summary>Flat [x0,y0,z0,x1,y1,z1,...] -> Vector3[]. A length that isn't a multiple of 3 is a caller bug, not something to guess around.</summary>
		private static Vector3[] ToVectors( double[] flat )
		{
			if ( flat.Length % 3 != 0 )
			{
				throw new ArgumentException( "Flat vector array length must be a multiple of 3.", nameof( flat ) );
			}

			Vector3[] vectors = new Vector3[ flat.Length / 3 ];
			for ( int i = 0; i < vectors.Length; i++ )
			{
				vectors[ i ] = new Vector3( (float)flat[ i * 3 ], (float)flat[ i * 3 + 1 ], (float)flat[ i * 3 + 2 ] );
			}

			return vectors;
		}

		#endregion
	}
}
