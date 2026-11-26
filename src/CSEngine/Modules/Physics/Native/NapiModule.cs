// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text;

namespace Physics.Wasm
{
	/// <summary>
	/// PhysicsBridge as a Node-API module: the native library exports napi_register_module_v1, and the host (Node,
	/// Electron's utility process) calls it when process.dlopen loads the file. Each function takes its arguments from
	/// JavaScript and calls the bridge method of the same name - the surface of PhysicsBridgeContract.ts, with two
	/// differences the TypeScript loader (PhysicsNativeLoader.ts) smooths over: what the browser build gives as a view of
	/// its memory comes as a typed array of its own, and the SDF chunk is written with ChunkWrite instead of a view.
	/// The napi_* functions are looked up in the host process at load time: no C++ compiler, no import library.
	/// An exception never leaves a function (it would end the process): it becomes a JavaScript Error.
	/// </summary>
	public static unsafe class NapiModule
	{
		private const int Float64Array = 8, Int32Array = 5;

		/// <summary>Threads the world steps on by default (the render, the game logic and the GPU need the others).</summary>
		private const int DefaultThreads = 4;

		private static delegate* unmanaged< nint, byte*, nuint, delegate* unmanaged< nint, nint, nint >, nint, nint*, int > _createFunction;
		private static delegate* unmanaged< nint, nint, byte*, nint, int > _setNamedProperty;
		private static delegate* unmanaged< nint, nint, nuint*, nint*, nint*, nint*, int > _getCbInfo;
		private static delegate* unmanaged< nint, nint, double*, int > _getValueDouble;
		private static delegate* unmanaged< nint, nint, byte*, int > _getValueBool;
		private static delegate* unmanaged< nint, double, nint*, int > _createDouble;
		private static delegate* unmanaged< nint, byte, nint*, int > _getBoolean;
		private static delegate* unmanaged< nint, nint*, int > _getUndefined;
		private static delegate* unmanaged< nint, nint, uint, nint*, int > _createReference;
		private static delegate* unmanaged< nint, nint, byte*, int > _isTypedArray;
		private static delegate* unmanaged< nint, nint, int*, nuint*, void**, nint*, nuint*, int > _getTypedArrayInfo;
		private static delegate* unmanaged< nint, nint, uint*, int > _getArrayLength;
		private static delegate* unmanaged< nint, nint, uint, nint*, int > _getElement;
		private static delegate* unmanaged< nint, nuint, void**, nint*, int > _createArrayBuffer;
		private static delegate* unmanaged< nint, int, nuint, nint, nuint, nint*, int > _createTypedArray;
		private static delegate* unmanaged< nint, byte*, byte*, int > _throwError;

		[UnmanagedCallersOnly( EntryPoint = "napi_register_module_v1" )]
		public static nint Register( nint env, nint exports )
		{
			_createFunction = (delegate* unmanaged< nint, byte*, nuint, delegate* unmanaged< nint, nint, nint >, nint, nint*, int >)HostInternal( "napi_create_function" );
			_setNamedProperty = (delegate* unmanaged< nint, nint, byte*, nint, int >)HostInternal( "napi_set_named_property" );
			_getCbInfo = (delegate* unmanaged< nint, nint, nuint*, nint*, nint*, nint*, int >)HostInternal( "napi_get_cb_info" );
			_getValueDouble = (delegate* unmanaged< nint, nint, double*, int >)HostInternal( "napi_get_value_double" );
			_getValueBool = (delegate* unmanaged< nint, nint, byte*, int >)HostInternal( "napi_get_value_bool" );
			_createDouble = (delegate* unmanaged< nint, double, nint*, int >)HostInternal( "napi_create_double" );
			_getBoolean = (delegate* unmanaged< nint, byte, nint*, int >)HostInternal( "napi_get_boolean" );
			_getUndefined = (delegate* unmanaged< nint, nint*, int >)HostInternal( "napi_get_undefined" );
			_createReference = (delegate* unmanaged< nint, nint, uint, nint*, int >)HostInternal( "napi_create_reference" );
			_isTypedArray = (delegate* unmanaged< nint, nint, byte*, int >)HostInternal( "napi_is_typedarray" );
			_getTypedArrayInfo = (delegate* unmanaged< nint, nint, int*, nuint*, void**, nint*, nuint*, int >)HostInternal( "napi_get_typedarray_info" );
			_getArrayLength = (delegate* unmanaged< nint, nint, uint*, int >)HostInternal( "napi_get_array_length" );
			_getElement = (delegate* unmanaged< nint, nint, uint, nint*, int >)HostInternal( "napi_get_element" );
			_createArrayBuffer = (delegate* unmanaged< nint, nuint, void**, nint*, int >)HostInternal( "napi_create_arraybuffer" );
			_createTypedArray = (delegate* unmanaged< nint, int, nuint, nint, nuint, nint*, int >)HostInternal( "napi_create_typedarray" );
			_throwError = (delegate* unmanaged< nint, byte*, byte*, int >)HostInternal( "napi_throw_error" );

			ExportInternal( env, exports, "CreateWorld", &CreateWorld );
			ExportInternal( env, exports, "CreateWorldZUp", &CreateWorldZUp );
			ExportInternal( env, exports, "DestroyWorld", &DestroyWorld );
			ExportInternal( env, exports, "AddBoxShape", &AddBoxShape );
			ExportInternal( env, exports, "AddSphereShape", &AddSphereShape );
			ExportInternal( env, exports, "AddCapsuleShape", &AddCapsuleShape );
			ExportInternal( env, exports, "AddCylinderShape", &AddCylinderShape );
			ExportInternal( env, exports, "AddConvexHullShape", &AddConvexHullShape );
			ExportInternal( env, exports, "AddTriangleMeshShape", &AddTriangleMeshShape );
			ExportInternal( env, exports, "ChunkWrite", &ChunkWrite );
			ExportInternal( env, exports, "AddIndexedMeshShape", &AddIndexedMeshShape );
			ExportInternal( env, exports, "RemoveShape", &RemoveShape );
			ExportInternal( env, exports, "AddDynamicBody", &AddDynamicBody );
			ExportInternal( env, exports, "AddKinematicBody", &AddKinematicBody );
			ExportInternal( env, exports, "AddStaticBody", &AddStaticBody );
			ExportInternal( env, exports, "RemoveBody", &RemoveBody );
			ExportInternal( env, exports, "SurfaceChanged", &SurfaceChanged );
			ExportInternal( env, exports, "SetStaticShape", &SetStaticShape );
			ExportInternal( env, exports, "RemoveStatic", &RemoveStatic );
			ExportInternal( env, exports, "BodyExists", &BodyExists );
			ExportInternal( env, exports, "GetBodyPose", &GetBodyPose );
			ExportInternal( env, exports, "SetBodyPose", &SetBodyPose );
			ExportInternal( env, exports, "SetKinematicTarget", &SetKinematicTarget );
			ExportInternal( env, exports, "SetContinuousCollision", &SetContinuousCollision );
			ExportInternal( env, exports, "GetContinuousFastBodies", &GetContinuousFastBodies );
			ExportInternal( env, exports, "GetStepPhases", &GetStepPhases );
			ExportInternal( env, exports, "SetAwakeState", &SetAwakeState );
			ExportInternal( env, exports, "GetAwakeState", &GetAwakeState );
			ExportInternal( env, exports, "GetLinearVelocity", &GetLinearVelocity );
			ExportInternal( env, exports, "SetLinearVelocity", &SetLinearVelocity );
			ExportInternal( env, exports, "GetAngularVelocity", &GetAngularVelocity );
			ExportInternal( env, exports, "SetAngularVelocity", &SetAngularVelocity );
			ExportInternal( env, exports, "ApplyImpulse", &ApplyImpulse );
			ExportInternal( env, exports, "MoveCharacter", &MoveCharacter );
			ExportInternal( env, exports, "SetCharacterController", &SetCharacterController );
			ExportInternal( env, exports, "RemoveCharacterController", &RemoveCharacterController );
			ExportInternal( env, exports, "SetCharacterIntent", &SetCharacterIntent );
			ExportInternal( env, exports, "GetCharacterStates", &GetCharacterStates );
			ExportInternal( env, exports, "SweepProjectile", &SweepProjectile );
			ExportInternal( env, exports, "SweepSphereCast", &SweepSphereCast );
			ExportInternal( env, exports, "QueryResult", &QueryResult );
			ExportInternal( env, exports, "Step", &Step );
			ExportInternal( env, exports, "GetLastOverlapEvents", &GetLastOverlapEvents );
			UnthrottleInternal();
			return exports;
		}

		/// <summary>
		/// The physics process at full speed: Windows runs a background process like Electron's utility one with power
		/// throttling (EcoQoS: efficiency cores, low clocks) - the same step took 11-13 ms there and 2.5 ms in Node. The
		/// process asks to be left out of it, and above normal priority (it paces the game).
		/// </summary>
		private static void UnthrottleInternal()
		{
			if ( !OperatingSystem.IsWindows() )
			{
				return;
			}
			// PROCESS_POWER_THROTTLING_STATE { Version 1, ControlMask EXECUTION_SPEED, StateMask 0: not throttled }
			uint* state = stackalloc uint[ 3 ] { 1, 1, 0 };
			nint process = GetCurrentProcess();
			_ = SetProcessInformation( process, 4 /* ProcessPowerThrottling */, state, 12 );
			_ = SetPriorityClass( process, 0x8000 /* ABOVE_NORMAL_PRIORITY_CLASS */ );
			// and the thread JavaScript runs on (the one that steps): Chromium lowers a utility process's main thread
			nint thread = GetCurrentThread();
			_ = SetThreadPriority( thread, 0x00020000 /* THREAD_MODE_BACKGROUND_END */ );
			_ = SetThreadInformation( thread, 3 /* ThreadPowerThrottling */, state, 12 );
			_ = SetThreadPriority( thread, 1 /* THREAD_PRIORITY_ABOVE_NORMAL */ );
		}

		[DllImport( "kernel32" )]
		private static extern nint GetCurrentThread();

		[DllImport( "kernel32" )]
		private static extern int SetThreadPriority( nint thread, int priority );

		[DllImport( "kernel32" )]
		private static extern int SetThreadInformation( nint thread, int informationClass, void* information, int size );

		[DllImport( "kernel32" )]
		private static extern nint GetCurrentProcess();

		[DllImport( "kernel32" )]
		private static extern int SetProcessInformation( nint process, int informationClass, void* information, int size );

		[DllImport( "kernel32" )]
		private static extern int SetPriorityClass( nint process, uint priorityClass );

		#region The bridge's methods

		[UnmanagedCallersOnly]
		private static nint CreateWorld( nint env, nint info ) => RunInternal( env, info, &CreateWorldInternal );

		private static nint CreateWorldInternal( ref FNapiArgs a ) => CreateWorldInternal( ref a, zUp: false );

		[UnmanagedCallersOnly]
		private static nint CreateWorldZUp( nint env, nint info ) => RunInternal( env, info, &CreateWorldZUpInternal );

		private static nint CreateWorldZUpInternal( ref FNapiArgs a ) => CreateWorldInternal( ref a, zUp: true );

		private static nint CreateWorldInternal( ref FNapiArgs a, bool zUp )
		{
			// on the desktop the world steps on several threads (the browser's can't): CSE_PHYSICS_THREADS, or the default
			PhysicsBridge.ThreadCount = int.TryParse( Environment.GetEnvironmentVariable( "CSE_PHYSICS_THREADS" ), out int threads ) ? threads : DefaultThreads;
			bool multithreading = PhysicsBridge.ThreadCount != 1;
			if ( zUp )
			{
				PhysicsBridge.CreateWorldZUp( a.D( 0 ), a.D( 1 ), a.D( 2 ), a.I( 3 ), a.I( 4 ), multithreading, a.D( 6 ), a.D( 7 ) );
			}
			else
			{
				PhysicsBridge.CreateWorld( a.D( 0 ), a.D( 1 ), a.D( 2 ), a.I( 3 ), a.I( 4 ), multithreading, a.D( 6 ), a.D( 7 ) );
			}
			return a.Undefined();
		}

		[UnmanagedCallersOnly]
		private static nint DestroyWorld( nint env, nint info ) => RunInternal( env, info, &DestroyWorldInternal );

		private static nint DestroyWorldInternal( ref FNapiArgs a )
		{
			PhysicsBridge.DestroyWorld();
			return a.Undefined();
		}

		[UnmanagedCallersOnly]
		private static nint AddBoxShape( nint env, nint info ) => RunInternal( env, info, &AddBoxShapeInternal );

		private static nint AddBoxShapeInternal( ref FNapiArgs a ) => a.Number( PhysicsBridge.AddBoxShape( a.D( 0 ), a.D( 1 ), a.D( 2 ) ) );

		[UnmanagedCallersOnly]
		private static nint AddSphereShape( nint env, nint info ) => RunInternal( env, info, &AddSphereShapeInternal );

		private static nint AddSphereShapeInternal( ref FNapiArgs a ) => a.Number( PhysicsBridge.AddSphereShape( a.D( 0 ) ) );

		[UnmanagedCallersOnly]
		private static nint AddCapsuleShape( nint env, nint info ) => RunInternal( env, info, &AddCapsuleShapeInternal );

		private static nint AddCapsuleShapeInternal( ref FNapiArgs a ) => a.Number( PhysicsBridge.AddCapsuleShape( a.D( 0 ), a.D( 1 ) ) );

		[UnmanagedCallersOnly]
		private static nint AddCylinderShape( nint env, nint info ) => RunInternal( env, info, &AddCylinderShapeInternal );

		private static nint AddCylinderShapeInternal( ref FNapiArgs a ) => a.Number( PhysicsBridge.AddCylinderShape( a.D( 0 ), a.D( 1 ) ) );

		[UnmanagedCallersOnly]
		private static nint AddConvexHullShape( nint env, nint info ) => RunInternal( env, info, &AddConvexHullShapeInternal );

		private static nint AddConvexHullShapeInternal( ref FNapiArgs a ) => a.Doubles( PhysicsBridge.AddConvexHullShape( a.DoubleArray( 0 ), a.D( 1 ) ) );

		[UnmanagedCallersOnly]
		private static nint AddTriangleMeshShape( nint env, nint info ) => RunInternal( env, info, &AddTriangleMeshShapeInternal );

		private static nint AddTriangleMeshShapeInternal( ref FNapiArgs a ) =>
			a.Number( PhysicsBridge.AddTriangleMeshShape( a.DoubleArray( 0 ), a.D( 1 ), a.D( 2 ), a.D( 3 ) ) );

		[UnmanagedCallersOnly]
		private static nint ChunkWrite( nint env, nint info ) => RunInternal( env, info, &ChunkWriteInternal );

		/// <summary>ChunkWrite( bytes, source, offset ): the browser's ChunkBuffer( bytes ).set( source, offset ).</summary>
		private static nint ChunkWriteInternal( ref FNapiArgs a )
		{
			ArraySegment<byte> chunk = PhysicsBridge.ChunkBuffer( a.I( 0 ) );
			a.TypedBytes( 1 ).CopyTo( chunk.AsSpan( a.I( 2 ) ) );
			return a.Undefined();
		}

		[UnmanagedCallersOnly]
		private static nint AddIndexedMeshShape( nint env, nint info ) => RunInternal( env, info, &AddIndexedMeshShapeInternal );

		private static nint AddIndexedMeshShapeInternal( ref FNapiArgs a ) => a.Number( PhysicsBridge.AddIndexedMeshShape( a.I( 0 ), a.I( 1 ) ) );

		[UnmanagedCallersOnly]
		private static nint RemoveShape( nint env, nint info ) => RunInternal( env, info, &RemoveShapeInternal );

		private static nint RemoveShapeInternal( ref FNapiArgs a )
		{
			PhysicsBridge.RemoveShape( a.I( 0 ) );
			return a.Undefined();
		}

		[UnmanagedCallersOnly]
		private static nint AddDynamicBody( nint env, nint info ) => RunInternal( env, info, &AddDynamicBodyInternal );

		private static nint AddDynamicBodyInternal( ref FNapiArgs a ) => a.Number( PhysicsBridge.AddDynamicBody(
			a.I( 0 ), a.D( 1 ), a.D( 2 ), a.D( 3 ), a.D( 4 ), a.D( 5 ), a.D( 6 ), a.D( 7 ), a.D( 8 ), a.I( 9 ), a.I( 10 ), a.I( 11 ), a.I( 12 ), a.B( 13 ) ) );

		[UnmanagedCallersOnly]
		private static nint AddKinematicBody( nint env, nint info ) => RunInternal( env, info, &AddKinematicBodyInternal );

		private static nint AddKinematicBodyInternal( ref FNapiArgs a ) => a.Number( PhysicsBridge.AddKinematicBody(
			a.I( 0 ), a.D( 1 ), a.D( 2 ), a.D( 3 ), a.D( 4 ), a.D( 5 ), a.D( 6 ), a.D( 7 ), a.I( 8 ), a.I( 9 ), a.I( 10 ), a.I( 11 ) ) );

		[UnmanagedCallersOnly]
		private static nint AddStaticBody( nint env, nint info ) => RunInternal( env, info, &AddStaticBodyInternal );

		private static nint AddStaticBodyInternal( ref FNapiArgs a ) => a.Number( PhysicsBridge.AddStaticBody(
			a.I( 0 ), a.D( 1 ), a.D( 2 ), a.D( 3 ), a.D( 4 ), a.D( 5 ), a.D( 6 ), a.D( 7 ), a.I( 8 ), a.I( 9 ), a.I( 10 ), a.I( 11 ) ) );

		[UnmanagedCallersOnly]
		private static nint RemoveBody( nint env, nint info ) => RunInternal( env, info, &RemoveBodyInternal );

		private static nint RemoveBodyInternal( ref FNapiArgs a )
		{
			PhysicsBridge.RemoveBody( a.I( 0 ) );
			return a.Undefined();
		}

		[UnmanagedCallersOnly]
		private static nint SurfaceChanged( nint env, nint info ) => RunInternal( env, info, &SurfaceChangedInternal );

		private static nint SurfaceChangedInternal( ref FNapiArgs a )
		{
			PhysicsBridge.SurfaceChanged( a.I( 0 ) );
			return a.Undefined();
		}

		[UnmanagedCallersOnly]
		private static nint SetStaticShape( nint env, nint info ) => RunInternal( env, info, &SetStaticShapeInternal );

		private static nint SetStaticShapeInternal( ref FNapiArgs a )
		{
			PhysicsBridge.SetStaticShape( a.I( 0 ), a.I( 1 ) );
			return a.Undefined();
		}

		[UnmanagedCallersOnly]
		private static nint RemoveStatic( nint env, nint info ) => RunInternal( env, info, &RemoveStaticInternal );

		private static nint RemoveStaticInternal( ref FNapiArgs a )
		{
			PhysicsBridge.RemoveStatic( a.I( 0 ) );
			return a.Undefined();
		}

		[UnmanagedCallersOnly]
		private static nint BodyExists( nint env, nint info ) => RunInternal( env, info, &BodyExistsInternal );

		private static nint BodyExistsInternal( ref FNapiArgs a ) => a.Boolean( PhysicsBridge.BodyExists( a.I( 0 ) ) );

		[UnmanagedCallersOnly]
		private static nint GetBodyPose( nint env, nint info ) => RunInternal( env, info, &GetBodyPoseInternal );

		private static nint GetBodyPoseInternal( ref FNapiArgs a ) => a.Doubles( PhysicsBridge.GetBodyPose( a.I( 0 ) ) );

		[UnmanagedCallersOnly]
		private static nint SetBodyPose( nint env, nint info ) => RunInternal( env, info, &SetBodyPoseInternal );

		private static nint SetBodyPoseInternal( ref FNapiArgs a )
		{
			PhysicsBridge.SetBodyPose( a.I( 0 ), a.D( 1 ), a.D( 2 ), a.D( 3 ), a.D( 4 ), a.D( 5 ), a.D( 6 ), a.D( 7 ) );
			return a.Undefined();
		}

		[UnmanagedCallersOnly]
		private static nint SetKinematicTarget( nint env, nint info ) => RunInternal( env, info, &SetKinematicTargetInternal );

		private static nint SetKinematicTargetInternal( ref FNapiArgs a )
		{
			PhysicsBridge.SetKinematicTarget( a.I( 0 ), a.D( 1 ), a.D( 2 ), a.D( 3 ), a.D( 4 ), a.D( 5 ), a.D( 6 ), a.D( 7 ) );
			return a.Undefined();
		}

		[UnmanagedCallersOnly]
		private static nint SetContinuousCollision( nint env, nint info ) => RunInternal( env, info, &SetContinuousCollisionInternal );

		private static nint SetContinuousCollisionInternal( ref FNapiArgs a )
		{
			PhysicsBridge.SetContinuousCollision( a.B( 0 ) );
			return a.Undefined();
		}

		[UnmanagedCallersOnly]
		private static nint GetContinuousFastBodies( nint env, nint info ) => RunInternal( env, info, &GetContinuousFastBodiesInternal );

		private static nint GetContinuousFastBodiesInternal( ref FNapiArgs a ) => a.Number( PhysicsBridge.GetContinuousFastBodies() );

		[UnmanagedCallersOnly]
		private static nint GetStepPhases( nint env, nint info ) => RunInternal( env, info, &GetStepPhasesInternal );

		private static nint GetStepPhasesInternal( ref FNapiArgs a ) => a.Doubles( PhysicsBridge.GetStepPhases() );

		[UnmanagedCallersOnly]
		private static nint SetAwakeState( nint env, nint info ) => RunInternal( env, info, &SetAwakeStateInternal );

		private static nint SetAwakeStateInternal( ref FNapiArgs a )
		{
			PhysicsBridge.SetAwakeState( a.I( 0 ), a.B( 1 ) );
			return a.Undefined();
		}

		[UnmanagedCallersOnly]
		private static nint GetAwakeState( nint env, nint info ) => RunInternal( env, info, &GetAwakeStateInternal );

		private static nint GetAwakeStateInternal( ref FNapiArgs a ) => a.Boolean( PhysicsBridge.GetAwakeState( a.I( 0 ) ) );

		[UnmanagedCallersOnly]
		private static nint GetLinearVelocity( nint env, nint info ) => RunInternal( env, info, &GetLinearVelocityInternal );

		private static nint GetLinearVelocityInternal( ref FNapiArgs a ) => a.Doubles( PhysicsBridge.GetLinearVelocity( a.I( 0 ) ) );

		[UnmanagedCallersOnly]
		private static nint SetLinearVelocity( nint env, nint info ) => RunInternal( env, info, &SetLinearVelocityInternal );

		private static nint SetLinearVelocityInternal( ref FNapiArgs a )
		{
			PhysicsBridge.SetLinearVelocity( a.I( 0 ), a.D( 1 ), a.D( 2 ), a.D( 3 ) );
			return a.Undefined();
		}

		[UnmanagedCallersOnly]
		private static nint GetAngularVelocity( nint env, nint info ) => RunInternal( env, info, &GetAngularVelocityInternal );

		private static nint GetAngularVelocityInternal( ref FNapiArgs a ) => a.Doubles( PhysicsBridge.GetAngularVelocity( a.I( 0 ) ) );

		[UnmanagedCallersOnly]
		private static nint SetAngularVelocity( nint env, nint info ) => RunInternal( env, info, &SetAngularVelocityInternal );

		private static nint SetAngularVelocityInternal( ref FNapiArgs a )
		{
			PhysicsBridge.SetAngularVelocity( a.I( 0 ), a.D( 1 ), a.D( 2 ), a.D( 3 ) );
			return a.Undefined();
		}

		[UnmanagedCallersOnly]
		private static nint ApplyImpulse( nint env, nint info ) => RunInternal( env, info, &ApplyImpulseInternal );

		private static nint ApplyImpulseInternal( ref FNapiArgs a )
		{
			PhysicsBridge.ApplyImpulse( a.I( 0 ), a.D( 1 ), a.D( 2 ), a.D( 3 ), a.D( 4 ), a.D( 5 ), a.D( 6 ) );
			return a.Undefined();
		}

		[UnmanagedCallersOnly]
		private static nint MoveCharacter( nint env, nint info ) => RunInternal( env, info, &MoveCharacterInternal );

		private static nint MoveCharacterInternal( ref FNapiArgs a ) => a.Doubles( PhysicsBridge.MoveCharacter(
			a.I( 0 ), a.D( 1 ), a.D( 2 ), a.D( 3 ), a.D( 4 ), a.D( 5 ), a.D( 6 ), a.D( 7 ), a.D( 8 ), a.D( 9 ), a.I( 10 ), a.I( 11 ), a.I( 12 ), a.D( 13 ), a.D( 14 ), a.D( 15 ) ) );

		[UnmanagedCallersOnly]
		private static nint SetCharacterController( nint env, nint info ) => RunInternal( env, info, &SetCharacterControllerInternal );

		private static nint SetCharacterControllerInternal( ref FNapiArgs a )
		{
			PhysicsBridge.SetCharacterController(
				a.I( 0 ), a.D( 1 ), a.D( 2 ), a.I( 3 ), a.I( 4 ), a.I( 5 ), a.D( 6 ), a.D( 7 ), a.D( 8 ), a.I( 9 ),
				a.D( 10 ), a.D( 11 ), a.D( 12 ), a.D( 13 ), a.D( 14 ), a.D( 15 ), a.D( 16 ), a.D( 17 ), a.D( 18 ), a.D( 19 ) );
			return a.Undefined();
		}

		[UnmanagedCallersOnly]
		private static nint RemoveCharacterController( nint env, nint info ) => RunInternal( env, info, &RemoveCharacterControllerInternal );

		private static nint RemoveCharacterControllerInternal( ref FNapiArgs a )
		{
			PhysicsBridge.RemoveCharacterController( a.I( 0 ) );
			return a.Undefined();
		}

		[UnmanagedCallersOnly]
		private static nint SetCharacterIntent( nint env, nint info ) => RunInternal( env, info, &SetCharacterIntentInternal );

		private static nint SetCharacterIntentInternal( ref FNapiArgs a )
		{
			PhysicsBridge.SetCharacterIntent( a.I( 0 ), a.D( 1 ), a.D( 2 ), a.D( 3 ), a.B( 4 ), a.B( 5 ), a.D( 6 ), a.B( 7 ), a.D( 8 ), a.D( 9 ), a.D( 10 ) );
			return a.Undefined();
		}

		[UnmanagedCallersOnly]
		private static nint GetCharacterStates( nint env, nint info ) => RunInternal( env, info, &GetCharacterStatesInternal );

		private static nint GetCharacterStatesInternal( ref FNapiArgs a ) => a.Doubles( PhysicsBridge.GetCharacterStates() );

		[UnmanagedCallersOnly]
		private static nint SweepProjectile( nint env, nint info ) => RunInternal( env, info, &SweepProjectileInternal );

		private static nint SweepProjectileInternal( ref FNapiArgs a )
		{
			PhysicsBridge.SweepProjectile(
				a.I( 0 ), a.D( 1 ), a.D( 2 ), a.D( 3 ), a.D( 4 ), a.D( 5 ), a.D( 6 ), a.D( 7 ), a.D( 8 ), a.I( 9 ), a.I( 10 ) );
			return AnswerQueryInternal( ref a );
		}

		[UnmanagedCallersOnly]
		private static nint SweepSphereCast( nint env, nint info ) => RunInternal( env, info, &SweepSphereCastInternal );

		private static nint SweepSphereCastInternal( ref FNapiArgs a )
		{
			PhysicsBridge.SweepSphereCast(
				a.D( 0 ), a.D( 1 ), a.D( 2 ), a.D( 3 ), a.D( 4 ), a.D( 5 ), a.D( 6 ), a.D( 7 ), a.I( 8 ), a.I( 9 ), a.I( 10 ) );
			return AnswerQueryInternal( ref a );
		}

		/// <summary>
		/// The memory of the Float64Array QueryResult handed out: a query's answer is copied there (the browser
		/// build's JS reads PhysicsBridge.QueryResult in place; here JS memory and ours are apart). Kept alive by a
		/// reference, so the pointer stays good.
		/// </summary>
		private static double* _queryOut;

		[UnmanagedCallersOnly]
		private static nint QueryResult( nint env, nint info ) => RunInternal( env, info, &QueryResultInternal );

		private static nint QueryResultInternal( ref FNapiArgs a )
		{
			nint array = a.Doubles( PhysicsBridge.QueryResult );
			int type;
			nuint length;
			void* data;
			nint reference;
			CheckInternal( _getTypedArrayInfo( a.Env, array, &type, &length, &data, null, null ) );
			CheckInternal( _createReference( a.Env, array, 1, &reference ) );
			_queryOut = (double*)data;
			return array;
		}

		/// <summary>The answer into the array JS reads (nothing made per query).</summary>
		private static nint AnswerQueryInternal( ref FNapiArgs a )
		{
			if ( _queryOut != null )
			{
				PhysicsBridge.QueryResult.CopyTo( new Span<double>( _queryOut, PhysicsBridge.QueryResultLength ) );
			}
			return a.Undefined();
		}

		[UnmanagedCallersOnly]
		private static nint Step( nint env, nint info ) => RunInternal( env, info, &StepInternal );

		private static nint StepInternal( ref FNapiArgs a ) => a.Doubles( PhysicsBridge.Step( a.D( 0 ) ) );

		[UnmanagedCallersOnly]
		private static nint GetLastOverlapEvents( nint env, nint info ) => RunInternal( env, info, &GetLastOverlapEventsInternal );

		private static nint GetLastOverlapEventsInternal( ref FNapiArgs a ) => a.Ints( PhysicsBridge.GetLastOverlapEvents() );

		#endregion

		#region Marshalling

		/// <summary>A call's arguments (at most <see cref="Max"/>) and what makes its JavaScript answer.</summary>
		private ref struct FNapiArgs
		{
			public const int Max = 24;

			public nint Env;
			public Span<nint> Values;
			public int Count;

			public readonly double D( int i ) => ValueInternal( i, out double value ) ? value : 0;

			public readonly int I( int i ) => (int)D( i );

			public readonly bool B( int i )
			{
				byte value = 0;
				return i < Count && _getValueBool( Env, Values[ i ], &value ) == 0 && value != 0;
			}

			/// <summary>A number[] or a typed array of numbers as doubles.</summary>
			public readonly double[] DoubleArray( int i )
			{
				nint value = Values[ i ];
				byte typed = 0;
				CheckInternal( _isTypedArray( Env, value, &typed ) );
				if ( typed != 0 )
				{
					int type;
					nuint length;
					void* data;
					CheckInternal( _getTypedArrayInfo( Env, value, &type, &length, &data, null, null ) );
					return type == Float64Array
						? new ReadOnlySpan<double>( data, (int)length ).ToArray()
						: throw new ArgumentException( $"argument {i}: a Float64Array or a number[] is expected" );
				}
				uint count;
				CheckInternal( _getArrayLength( Env, value, &count ) );
				double[] result = new double[ count ];
				for ( uint k = 0; k < count; k++ )
				{
					nint element;
					double number;
					CheckInternal( _getElement( Env, value, k, &element ) );
					CheckInternal( _getValueDouble( Env, element, &number ) );
					result[ k ] = number;
				}
				return result;
			}

			/// <summary>A typed array's bytes, in place.</summary>
			public readonly ReadOnlySpan<byte> TypedBytes( int i )
			{
				int type;
				nuint length;
				void* data;
				nint buffer;
				nuint offset;
				CheckInternal( _getTypedArrayInfo( Env, Values[ i ], &type, &length, &data, &buffer, &offset ) );
				return type == 1 ? new ReadOnlySpan<byte>( data, (int)length ) : throw new ArgumentException( $"argument {i}: a Uint8Array is expected" );
			}

			public readonly nint Undefined()
			{
				nint result;
				CheckInternal( _getUndefined( Env, &result ) );
				return result;
			}

			public readonly nint Number( double value )
			{
				nint result;
				CheckInternal( _createDouble( Env, value, &result ) );
				return result;
			}

			public readonly nint Boolean( bool value )
			{
				nint result;
				CheckInternal( _getBoolean( Env, value ? (byte)1 : (byte)0, &result ) );
				return result;
			}

			/// <summary>A Float64Array of its own with the numbers.</summary>
			public readonly nint Doubles( ReadOnlySpan<double> values )
			{
				nint buffer = BufferInternal( values.Length * sizeof( double ), out void* data );
				values.CopyTo( new Span<double>( data, values.Length ) );
				nint result;
				CheckInternal( _createTypedArray( Env, Float64Array, (nuint)values.Length, buffer, 0, &result ) );
				return result;
			}

			/// <summary>An Int32Array of its own with the numbers.</summary>
			public readonly nint Ints( ReadOnlySpan<int> values )
			{
				nint buffer = BufferInternal( values.Length * sizeof( int ), out void* data );
				values.CopyTo( new Span<int>( data, values.Length ) );
				nint result;
				CheckInternal( _createTypedArray( Env, Int32Array, (nuint)values.Length, buffer, 0, &result ) );
				return result;
			}

			private readonly nint BufferInternal( int bytes, out void* data )
			{
				nint buffer;
				void* start;
				CheckInternal( _createArrayBuffer( Env, (nuint)bytes, &start, &buffer ) );
				data = start;
				return buffer;
			}

			private readonly bool ValueInternal( int i, out double value )
			{
				double read = 0;
				bool ok = i < Count && _getValueDouble( Env, Values[ i ], &read ) == 0;
				value = read;
				return ok;
			}
		}

		/// <summary>Runs a method with the call's arguments; an exception becomes a JavaScript Error.</summary>
		private static nint RunInternal( nint env, nint info, delegate*< ref FNapiArgs, nint > method )
		{
			nint* values = stackalloc nint[ FNapiArgs.Max ];
			nuint count = FNapiArgs.Max;
			FNapiArgs args = new() { Env = env };
			try
			{
				CheckInternal( _getCbInfo( env, info, &count, values, null, null ) );
				args.Values = new Span<nint>( values, FNapiArgs.Max );
				args.Count = (int)Math.Min( count, (nuint)FNapiArgs.Max );
				return method( ref args );
			}
			catch ( Exception error )
			{
				fixed ( byte* message = Encoding.UTF8.GetBytes( $"{error.GetType().Name}: {error.Message}\0" ) )
				{
					_throwError( env, null, message );
				}
				return 0;
			}
		}

		private static void CheckInternal( int status )
		{
			if ( status != 0 )
			{
				throw new InvalidOperationException( $"Node-API call failed (status {status})" );
			}
		}

		private static void ExportInternal( nint env, nint exports, string name, delegate* unmanaged< nint, nint, nint > function )
		{
			fixed ( byte* utf8 = Encoding.UTF8.GetBytes( name + "\0" ) )
			{
				nint value;
				CheckInternal( _createFunction( env, utf8, (nuint)name.Length, function, 0, &value ) );
				CheckInternal( _setNamedProperty( env, exports, utf8, value ) );
			}
		}

		/// <summary>A napi_* function of the host process (the executable that loaded this library).</summary>
		private static nint HostInternal( string name )
		{
			nint function = OperatingSystem.IsWindows()
				? GetProcAddress( GetModuleHandleW( 0 ), name )
				: dlsym( 0, name );
			return function != 0 ? function : throw new EntryPointNotFoundException( $"{name} is not in the host process" );
		}

		[DllImport( "kernel32" )]
		private static extern nint GetModuleHandleW( nint name );

		[DllImport( "kernel32", CharSet = CharSet.Ansi, BestFitMapping = false )]
		private static extern nint GetProcAddress( nint module, string name );

		// RTLD_DEFAULT (0): every library the process loaded, the executable first
		[DllImport( "libc", CharSet = CharSet.Ansi, BestFitMapping = false )]
		private static extern nint dlsym( nint handle, string name );

		#endregion
	}
}
