// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/**
 * Flat number array as the .NET JS marshaller hands it back (a plain
 * `number[]`; typed arrays are accepted too).
 */
export type FFlatNumbers = ArrayLike<number>;

/**
 * A view of the bridge's own memory (.NET's JSType.MemoryView): no per-number
 * marshalling. It is valid until the bridge's next Step: copy it out (`slice`)
 * and `dispose` it, as `ReadView` does.
 */
export interface TBridgeView<T> {
	readonly length: number;
	slice(): T;
	dispose(): void;
}

/** A view of bridge memory JS writes into (`set`), then disposes. */
export interface IWritableBridgeView {
	readonly length: number;
	set( source: Uint8Array, targetOffset?: number ): void;
	dispose(): void;
}

/** Copies a bridge view out and lets the bridge have its memory back. */
export function ReadView<T>( view: TBridgeView<T> ): T {
	try {
		return view.slice();
	} finally {
		view.dispose();
	}
}

/**
 * The JS surface of PhysicsBridge.cs's [JSExport] methods, written by hand
 * because the wasm build is not part of the TypeScript build. Ids are minted by
 * the bridge; `ownerId` is echoed back in events and sweeps (the entity id).
 */
export interface IPhysicsBridgeExports {
	//#region World

	CreateWorld(
		gravityX: number, gravityY: number, gravityZ: number,
		velocityIterations: number,
		substeps: number,
		useMultithreading: boolean,
		frictionCoefficient: number,
		maximumRecoveryVelocity: number
	): void;
	CreateWorldZUp?: IPhysicsBridgeExports["CreateWorld"];
	DestroyWorld(): void;

	//#endregion

	//#region Shapes

	AddBoxShape( sizeX: number, sizeY: number, sizeZ: number ): number;
	AddSphereShape( radius: number ): number;
	/**
	 * `cylinderLength` is the straight segment only, not the total capped
	 * length.
	 */
	AddCapsuleShape( radius: number, cylinderLength: number ): number;
	AddCylinderShape( radius: number, height: number ): number;
	/** Returns [shapeId, centroidOffsetX, centroidOffsetY, centroidOffsetZ]. */
	AddConvexHullShape( points: number[], mass: number ): FFlatNumbers;
	/**
	 * Static-only. `triangleVertices` is a flat triangle soup (length % 9 ==
	 * 0).
	 */
	AddTriangleMeshShape(
		triangleVertices: number[],
		scaleX: number,
		scaleY: number,
		scaleZ: number
	): number;
	/**
	 * The bridge's buffer for an SDF chunk, `bytes` long: write the chunk's
	 * positions (Float32Array bytes) and then its indices (Uint16Array bytes)
	 * in, and dispose it.
	 */
	ChunkBuffer( bytes: number ): IWritableBridgeView;
	/**
	 * Static-only: a mesh from the chunk in ChunkBuffer. 0 when no triangle
	 * has area.
	 */
	AddIndexedMeshShape( positionBytes: number, indexBytes: number ): number;
	/** Frees a shape nothing uses any more. */
	RemoveShape( shapeId: number ): void;
	/** Swaps a static's shape in place, waking what rests on it. */
	SetStaticShape( staticId: number, shapeId: number ): void;

	//#endregion

	//#region Bodies

	/**
	 * `kind` is PhysicsObjectKind: 0 Solid, 1 Character, 2 Trigger, 3
	 * Projectile.
	 */
	AddDynamicBody(
		shapeId: number,
		posX: number, posY: number, posZ: number,
		quatX: number, quatY: number, quatZ: number, quatW: number,
		mass: number,
		layer: number, mask: number, ownerId: number,
		kind: number,
		continuousDetection: boolean
	): number;
	AddKinematicBody(
		shapeId: number,
		posX: number, posY: number, posZ: number,
		quatX: number, quatY: number, quatZ: number, quatW: number,
		layer: number, mask: number, ownerId: number,
		kind: number
	): number;
	AddStaticBody(
		shapeId: number,
		posX: number, posY: number, posZ: number,
		quatX: number, quatY: number, quatZ: number, quatW: number,
		layer: number, mask: number, ownerId: number,
		kind: number
	): number;

	RemoveBody( bodyId: number ): void;
	RemoveStatic( staticId: number ): void;
	BodyExists( bodyId: number ): boolean;

	/** Returns [posX, posY, posZ, quatX, quatY, quatZ, quatW]. */
	GetBodyPose( bodyId: number ): FFlatNumbers;
	SetBodyPose(
		bodyId: number,
		posX: number, posY: number, posZ: number,
		quatX: number, quatY: number, quatZ: number, quatW: number
	): void;

	/**
	 * The next pose a kinematic body should reach, a step later: it moves
	 * there, pushing what it meets (targets are taken one a step).
	 */
	SetKinematicTarget(
		bodyId: number,
		posX: number, posY: number, posZ: number,
		quatX: number, quatY: number, quatZ: number, quatW: number
	): void;

	SetAwakeState( bodyId: number, awake: boolean ): void;
	GetAwakeState( bodyId: number ): boolean;

	GetLinearVelocity( bodyId: number ): FFlatNumbers;
	SetLinearVelocity( bodyId: number, x: number, y: number, z: number ): void;
	GetAngularVelocity( bodyId: number ): FFlatNumbers;
	SetAngularVelocity( bodyId: number, x: number, y: number, z: number ): void;

	ApplyImpulse(
		bodyId: number,
		impulseX: number, impulseY: number, impulseZ: number,
		offsetX: number, offsetY: number, offsetZ: number
	): void;

	//#endregion

	//#region Character movement & sweeps

	/**
	 * Returns [posX, posY, posZ, isOnFloor(0/1), floorNormalX, floorNormalY,
	 * floorNormalZ, groundOwnerId, velX, velY, velZ].
	 */
	MoveCharacter(
		selfBodyId: number,
		posX: number, posY: number, posZ: number,
		velX: number, velY: number, velZ: number,
		dt: number,
		radius: number, cylinderLength: number,
		layer: number, mask: number,
		maxSlideIterations: number,
		skinWidth: number,
		maxFloorAngleDegrees: number,
		floorProbeDistance: number
	): FFlatNumbers;

	/**
	 * Makes a kinematic capsule body a character moved inside the step: its
	 * movement preset's traits turn its intent into a velocity, the mover
	 * moves it.
	 */
	SetCharacterController(
		bodyId: number,
		radius: number, cylinderLength: number,
		layer: number, mask: number,
		maxSlideIterations: number,
		skinWidth: number,
		maxFloorAngleDegrees: number,
		floorProbeDistance: number,
		preset: number,
		groundAcceleration: number, maxSpeed: number, groundFriction: number,
		airAcceleration: number, airMaxSpeed: number, airControl: number,
		jumpHeight: number, jumpBufferTime: number, coyoteTime: number,
		doom3JumpHeightInches: number
	): void;

	RemoveCharacterController( bodyId: number ): void;

	/**
	 * An SDF chunk was added or rebuilt: the bodies it closed over rise out
	 * of it over the next steps (the physics' own push-out).
	 */
	SurfaceChanged( staticId: number ): void;

	SetContinuousCollision( enabled: boolean ): void;

	/**
	 * Where the last Step's time went, in ms: sleep, bounding boxes, broad
	 * phase, collisions, flush, solve, continuous, optimize, before the
	 * timestep (characters, kinematics), after it (contacts, sensors).
	 */
	GetStepPhases(): TBridgeView<Float64Array<ArrayBuffer>>;

	/**
	 * What the character wants; a jump is held until a step uses it. With
	 * `setVelocity` the next step starts from velocity (a script set it).
	 */
	SetCharacterIntent(
		bodyId: number,
		wishX: number, wishY: number, wishZ: number,
		jump: boolean,
		noclip: boolean,
		noclipSpeed: number,
		setVelocity: boolean,
		velocityX: number, velocityY: number, velocityZ: number
	): void;

	/**
	 * The controlled characters after the last Step, 12 doubles each: [bodyId,
	 * position(3), velocity(3), onFloor(0/1), floorNormal(3), groundOwnerId].
	 */
	GetCharacterStates(): TBridgeView<Float64Array<ArrayBuffer>>;

	/**
	 * Answers in QueryResult: [hit(0/1), posX, posY, posZ, pointX, pointY,
	 * pointZ, normalX, normalY, normalZ, hitOwnerId].
	 */
	SweepProjectile(
		selfBodyId: number,
		posX: number, posY: number, posZ: number,
		velX: number, velY: number, velZ: number,
		dt: number,
		radius: number,
		layer: number, mask: number
	): void;

	/**
	 * `excludeBodyId` 0 = exclude nothing. Answers in QueryResult: [hit(0/1),
	 * posX, posY, posZ, pointX, pointY, pointZ, normalX, normalY, normalZ,
	 * distance, hitOwnerId].
	 */
	SweepSphereCast(
		originX: number, originY: number, originZ: number,
		dirX: number, dirY: number, dirZ: number,
		maxDistance: number,
		radius: number,
		layer: number, mask: number,
		excludeBodyId: number
	): void;

	/**
	 * The last query's answer (QUERY_RESULT_LENGTH doubles), read in place
	 * right after it: the bridge's own memory (the browser build), or an array
	 * the native one writes into. Nothing is made per query; ask again for
	 * each one (the view is renewed when the memory grows).
	 */
	QueryResult(): Float64Array;

	//#endregion

	//#region Stepping

	/**
	 * The bodies that moved (the awake ones; a sleeping body keeps its last
	 * state): BODY_STRIDE (14) doubles each, [bodyId, pos(3), quat(4),
	 * linearVelocity(3), angularVelocity(3)].
	 */
	Step( dt: number ): TBridgeView<Float64Array<ArrayBuffer>>;

	/**
	 * [ownerA, ownerB, entered(0/1)] triples from the most recent Step:
	 * contacts that began or ended, and bodies entering or leaving a trigger
	 * (ownerA is the trigger).
	 */
	GetLastOverlapEvents(): TBridgeView<Int32Array<ArrayBuffer>>;

	//#endregion
}

/** Doubles in the bridge's QueryResult (PhysicsBridge.QueryResultLength). */
export const QUERY_RESULT_LENGTH = 12;

/**
 * The browser build's [JSExport] surface as dotnet.js gives it: QueryResult is
 * not a method there, its address is.
 */
export type IPhysicsWasmExports = Omit<IPhysicsBridgeExports, "QueryResult"> & {
	/** Where QueryResult is in the module's memory (bytes). */
	QueryResultAddress(): number;
};

/**
 * Minimal slice of the generated `dotnet.js` boot API (net10.0 wasm-tools) that
 * we actually use.
 */
export interface IDotnetRuntimeApi {
	getConfig(): { mainAssemblyName: string; };
	getAssemblyExports( assemblyName: string ): Promise<{
		Physics: { Wasm: { PhysicsBridge: IPhysicsWasmExports; }; };
	}>;
	/** The module's memory as doubles (the same array until it grows). */
	localHeapViewF64(): Float64Array;
}

/**
 * The browser build's exports with QueryResult: a view of its memory at the
 * answer's address, made again only when the memory has grown.
 */
export function WasmBridge(
	exports: IPhysicsWasmExports,
	heap: () => Float64Array,
): IPhysicsBridgeExports {
	const start = exports.QueryResultAddress() / 8;
	let memory: Float64Array | null = null;
	let view: Float64Array = new Float64Array( 0 );

	return Object.assign( Object.create( exports ) as IPhysicsWasmExports, {
		QueryResult: (): Float64Array => {
			const current = heap();

			if ( current !== memory ) {
				memory = current;
				view = current.subarray( start, start + QUERY_RESULT_LENGTH );
			}
			return view;
		},
	} );
}

/** @deprecated Use FFlatNumbers. */
export type { FFlatNumbers as FlatNumbers };

/** @deprecated Use TBridgeView. */
export type { TBridgeView as BridgeView };

/** @deprecated Use IWritableBridgeView. */
export type { IWritableBridgeView as WritableBridgeView };

/** @deprecated Use IPhysicsBridgeExports. */
export type { IPhysicsBridgeExports as PhysicsBridgeExports };

/** @deprecated Use IPhysicsWasmExports. */
export type { IPhysicsWasmExports as PhysicsWasmExports };

/** @deprecated Use IDotnetRuntimeApi. */
export type { IDotnetRuntimeApi as DotnetRuntimeApi };
