// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/**
 * Collidable geometry kinds the physics worker can build (see
 * PhysicsWorld.ResolveShape).
 */
export const enum EPhysShape {
	Box = 0,
	Sphere,
	Capsule,
	Cylinder,
	ConvexHull,
	TriangleMesh,
}

export const enum EPhysBodyType {
	Static = 0,
	Dynamic,
	Kinematic,
}

/**
 * Values match Framework.Physics.PhysicsObjectKind on the C# side - they cross
 * the bridge as a raw int.
 */
export const enum EPhysObjectKind {
	Solid = 0,
	Character = 1,
	Trigger = 2,
	Projectile = 3,
}

export const enum EPhysOpType {
	SpawnBody = 0,
	RemoveBody,
	SetPose,
	/**
	 * Tick-bound: the physics worker derives linear/angular velocity from the
	 * pose delta over the step dt.
	 */
	SetKinematicTarget,
	SetLinearVelocity,
	SetAngularVelocity,
	ApplyImpulse,
	SetAwake,
	/**
	 * Tick-bound: consumed exactly once by the next step (latest command per
	 * character wins).
	 */
	MoveCharacter,
	Query,
	ResetWorld,
	Sync,
	/** An SDF mesh chunk: added, or swapped in place when rebuilt. */
	SdfChunk,
	RemoveSdfChunk,
	/**
	 * A character moved by the physics itself, inside its step (the mover's
	 * built-in traits): its capsule, layers, options and movement; sent again
	 * when they change.
	 */
	SetCharacterMover,
	/**
	 * What such a character wants this frame (wish, jump, noclip); a jump is
	 * held until a step uses it.
	 */
	CharacterIntent,
	/** A spawn/teleport's render slot and motion version, in command order. */
	BindRenderPose,
}

export const enum EPhysQueryType {
	SweepSphere = 0,
	SweepProjectile,
	AwakeState,
}

export const enum EPhysState {
	Ready = 0,
	Step,
	QueryResult,
	SyncAck,
	/**
	 * The wasm module could not be loaded - there will be no simulation this
	 * session.
	 */
	Failed,
	/** Physics loop stopped after all preceding step messages. */
	Paused,
}

export const enum ERendMesh {
	Sphere = 0,
	Box,
	Capsule,
	Cylinder,
	/**
	 * Raw triangle soup (flat x,y,z per vertex, 3 vertices per triangle) - used
	 * for convex hull / mesh test shapes.
	 */
	Triangles,
	Gltf,
	/** A point or spot light where the entity is (the Light component). */
	Light,
}

export const enum ERendOpType {
	SpawnEntity = 0,
	RemoveEntity,
	/**
	 * One message per rendered frame: the interpolated transform batch + camera
	 * pose, answering a frame request.
	 */
	Frame,
	ClearScene,
	SetVisible,
	SetColor,
	SetEnvironment,
	Sync,
	LoadModelCollision,
}

export const enum EInputEvtType {
	KeyDown = 0,
	KeyUp,
	PointerMove,
	PointerDown,
	PointerUp,
	/**
	 * Window/document lost focus or pointer lock changed: release everything so
	 * no key stays "stuck".
	 */
	ReleaseAll,
	/** The mouse wheel turned (a free-cursor scene). */
	Wheel,
	/** The cursor left the game view (a free-cursor scene). */
	PointerLeave,
	/**
	 * A gamepad's state: its buttons (0..1) and axes (-1..1), standard mapping.
	 */
	Gamepad,
}

export const enum ESoundType {
	Pcm = 0,
	Encoded,
}

export const enum ESoundAction {
	PlaySound = 0,
}

/**
 * Message types between the main thread, UiWorker and GameLogic
 * (UiProtocol.ts).
 */
export const enum EUiMsg {
	// main -> UiWorker
	Init = 0,
	PointerLock,
	PointerLockFailed,
	SelectScene,
	Resume,
	// UiWorker -> main
	State,
	RequestPointerLock,
	ExitPointerLock,
	Toast,
	// GameLogic -> UiWorker
	Scenes,
	LoadProgress,
	LoadFinished,
	LoadFailed,
	Hud,
	Bars,
	// UiWorker -> GameLogic
	LoadScene,
	SetCapture,
	// Every direction: a plugin's named channel (see Engine/Core/Channels.ts)
	Channel,
	// Main -> UiWorker: Esc in a free-cursor scene (no pointer lock for the
	// browser to release)
	Pause,
	// Main -> UiWorker: the touch scheme is on or off (on: every scene plays
	// without taking the mouse)
	SetTouch,
}

/**
 * Message types of the render worker: from the main thread and to GameLogic
 * (RenderProtocol.ts, RenderGameLogicProtocol.ts).
 */
export const enum ERenderMsg {
	// main -> RenderWorker
	Init = 0,
	Resize,
	SetInspectorVisible,
	// RenderWorker -> GameLogic
	Ready,
	AssetLoaded,
	FrameRequest,
	SyncAck,
	ModelCollision,
}

/** main -> PhysicsWorker (PhysicsProtocol.ts). */
export const enum EPhysicsMsg {
	Init = 0,
	SetRunning,
}

/** main -> SdfWorker (SdfWorkerProtocol.ts). */
export const enum ESdfMsg {
	Init = 0,
}

/** main -> GameLogicWorker (GameLogicProtocol.ts). */
export const enum EGameLogicMsg {
	Init = 0,
	Input,
	SetFrameUpdatesPaused,
	AwaitPhysicsPause,
	CaptureAuthoredPoses,
	PrepareForExit,
	CaptureInspectorField,
	ApplyMethodBody,
	ManagedHotReloadIdentity,
	ApplyManagedHotReload,
}

/** main -> AudioWorker (AudioProtocol.ts). */
export const enum EAudioMsg {
	Init = 0,
}

/**
 * Which variant of the menu is shown: before the first Play, or after the
 * player released the mouse.
 */
export const enum EMenuMode {
	Start = 0,
	Paused,
}

/** @deprecated Use EUiMsg. */
export { EUiMsg as UiMsg };

/** @deprecated Use EMenuMode. */
export { EMenuMode as MenuMode };

/** @deprecated Use ERenderMsg. */
export { ERenderMsg as RenderMsg };

/** @deprecated Use EGameLogicMsg. */
export { EGameLogicMsg as GameLogicMsg };

/** @deprecated Use EPhysicsMsg. */
export { EPhysicsMsg as PhysicsMsg };

/** @deprecated Use ESdfMsg. */
export { ESdfMsg as SdfMsg };

/** @deprecated Use EAudioMsg. */
export { EAudioMsg as AudioMsg };

/** @deprecated Use EInputEvtType. */
export { EInputEvtType as InputEvtType };

/** @deprecated Use ESoundType. */
export { ESoundType as SoundType };

/** @deprecated Use ESoundAction. */
export { ESoundAction as SoundAction };

/** @deprecated Use EPhysShape. */
export { EPhysShape as PhysShape };

/** @deprecated Use EPhysBodyType. */
export { EPhysBodyType as PhysBodyType };

/** @deprecated Use EPhysObjectKind. */
export { EPhysObjectKind as PhysObjectKind };

/** @deprecated Use EPhysOpType. */
export { EPhysOpType as PhysOpType };

/** @deprecated Use EPhysQueryType. */
export { EPhysQueryType as PhysQueryType };

/** @deprecated Use EPhysState. */
export { EPhysState as PhysState };

/** @deprecated Use ERendMesh. */
export { ERendMesh as RendMesh };

/** @deprecated Use ERendOpType. */
export { ERendOpType as RendOpType };
