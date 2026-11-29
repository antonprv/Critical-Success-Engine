// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	EPhysBodyType,
	EPhysObjectKind,
	EPhysOpType as PhysOp,
	EPhysQueryType,
	EPhysShape,
	EPhysState,
} from "../Common/CommonEnums";
import type { FFlatTransform } from "./TransformProtocol";
import type { FSdfAppliedState } from "@cse/sdf";

type FTuple3 = [number, number, number];

export type FPhysicsShapeDescriptor =
	| { shape: EPhysShape.Box; size: FTuple3; } // full extents
	| { shape: EPhysShape.Sphere; radius: number; }
	// straight segment only, not total height
	| { shape: EPhysShape.Capsule; radius: number; cylinderLength: number; }
	| { shape: EPhysShape.Cylinder; radius: number; height: number; }
	/**
	 * Convex hull of a point cloud, flat [x0,y0,z0,x1,...]. CSPhysics
	 * re-centres it; PhysicsWorld compensates (see ShapeEntry.CentroidOffset).
	 */
	| { shape: EPhysShape.ConvexHull; points: number[]; }
	/**
	 * Static-only BVH triangle mesh, flat triangle soup [x0,y0,z0,...] (length
	 * % 9 == 0).
	 */
	| { shape: EPhysShape.TriangleMesh; vertices: number[]; scale: FTuple3; };

/**
 * Mirrors Framework.Physics.CharacterMoveOptions; omitted fields use the same
 * defaults as the C# struct.
 */
export interface FCharacterMoveOptionsDescriptor {
	maxSlideIterations?: number;
	skinWidth?: number;
	maxFloorAngleDegrees?: number;
	floorProbeDistance?: number;
}

/** The tunables of a character's movement (C# Physics.MovementProfile). */
export interface FMovementProfileDescriptor {
	GroundAcceleration: number;
	MaxSpeed: number;
	GroundFriction: number;
	AirAcceleration: number;
	AirMaxSpeed: number;
	AirControl: number;
	JumpHeight: number;
	JumpBufferTime: number;
	CoyoteTime: number;
}

/**
 * A character the physics moves inside its step (C# Physics.CharacterSetup):
 * the movement preset (MovementPreset, not Custom) and profile, the doom 3
 * jump, the layers and the mover's options.
 */
export interface FCharacterMoverDescriptor {
	preset: number;
	profile: FMovementProfileDescriptor;
	doom3JumpHeightInches: number;
	layer: number;
	mask: number;
	options?: FCharacterMoveOptionsDescriptor;
}

/** Mirrors Framework.Physics.PhysicsWorldSettings. */
export interface FPhysicsWorldSettingsDescriptor {
	/** With Z up, all positions, velocities and normals use the Blender world basis. */
	zUp?: boolean;
	/** Transitional game/renderer ports still exchange Y-up data with a Z-up solver. */
	legacyGameCoordinates?: boolean;
	gravity: FTuple3;
	velocityIterations?: number;
	substeps?: number;
	frictionCoefficient?: number;
	maximumRecoveryVelocity?: number;
}

export type FPhysicsQuery =
	| {
		type: EPhysQueryType.SweepSphere;
		origin: FTuple3;
		direction: FTuple3;
		maxDistance: number;
		radius: number;
		layer: number;
		mask: number;
		excludeEntityId?: number;
	}
	| {
		type: EPhysQueryType.SweepProjectile;
		// the projectile's own kinematic body (excluded from the sweep)
		entityId: number;
		position: FTuple3;
		velocity: FTuple3;
		dt: number;
		radius: number;
		layer: number;
		mask: number;
	}
	| { type: EPhysQueryType.AwakeState; entityId: number; };

export interface FShapeCastResult {
	hit: boolean;
	position: FTuple3;
	point: FTuple3;
	normal: FTuple3;
	distance: number;
	hitEntityId: number;
}

export interface FProjectileSweepResult {
	hit: boolean;
	position: FTuple3;
	point: FTuple3;
	normal: FTuple3;
	hitEntityId: number;
}

export type FPhysicsQueryResult = FShapeCastResult
	| FProjectileSweepResult
	| { awake: boolean; };

export type FPhysicsCommand =
	| {
		operation: PhysOp.SpawnBody;
		entityId: number;
		bodyType: EPhysBodyType;
		shape: FPhysicsShapeDescriptor;
		transform: FFlatTransform;
		layer: number;
		mask: number;
		objectKind: EPhysObjectKind;
		mass?: number; // dynamic only
		continuousDetection?: boolean;
		renderSlot?: number;
		renderVersion?: number;
	}
	| {
		operation: PhysOp.BindRenderPose;
		entityId: number;
		renderSlot: number;
		renderVersion: number;
	}
	| { operation: PhysOp.RemoveBody; entityId: number; }
	| { operation: PhysOp.SetPose; entityId: number; transform: FFlatTransform; }
	| {
		operation: PhysOp.SetKinematicTarget;
		entityId: number;
		transform: FFlatTransform;
	}
	| {
		operation: PhysOp.SetLinearVelocity;
		entityId: number;
		velocity: FTuple3;
	}
	| {
		operation: PhysOp.SetAngularVelocity;
		entityId: number;
		velocity: FTuple3;
	}
	| {
		operation: PhysOp.ApplyImpulse;
		entityId: number;
		impulse: FTuple3;
		offset: FTuple3;
	}
	| { operation: PhysOp.SetAwake; entityId: number; awake: boolean; }
	| {
		operation: PhysOp.MoveCharacter;
		entityId: number;
		velocity: FTuple3;
		layer: number;
		mask: number;
		options?: FCharacterMoveOptionsDescriptor;
	}
	| {
		operation: PhysOp.SetCharacterMover;
		entityId: number;
		/** Null: the character goes back to MoveCharacter from its script. */
		mover: FCharacterMoverDescriptor | null;
	}
	| {
		operation: PhysOp.CharacterIntent;
		entityId: number;
		wish: FTuple3;
		jump: boolean;
		noclip: boolean;
		noclipSpeed: number;
		/** A script set the velocity: the next step starts from it. */
		velocity?: FTuple3;
	}
	| { operation: PhysOp.Query; queryId: number; query: FPhysicsQuery; }
	| {
		operation: PhysOp.ResetWorld;
		settings: FPhysicsWorldSettingsDescriptor;
	}
	| { operation: PhysOp.Sync; token: number; }
	| {
		/**
		 * A chunk of the SDF world's surface (an CSSdfMeshChunks mesh, in
		 * world coordinates, wound counter-clockwise seen from outside). A
		 * chunk with this key already there is swapped in place; one without
		 * triangles removes it.
		 */
		operation: PhysOp.SdfChunk;
		key: string;
		positions: Float32Array;
		indices: Uint16Array;
		layer: number;
		mask: number;
		/** Reported in overlaps and sweep hits (an entity id, or 0). */
		ownerId: number;
	}
	| { operation: PhysOp.RemoveSdfChunk; key: string; };

/**
 * GameLogic -> Physics: a frame's commands in one message, `length` doubles of
 * `commands` in the PhysicsCommandBuffer layout; the rare commands it names are
 * `objects`, in order.
 */
export interface FGameLogicToPhysicsMessage {
	commands: Float64Array<ArrayBuffer>;
	length: number;
	objects: FPhysicsCommand[] | null;
	/**
	 * The commands' buffer was transferred: the physics gives it back with its
	 * next message (not when it was copied to another process).
	 */
	recycle: boolean;
	/**
	 * Snapshot buffers (a step's bodies and characters) the game logic has
	 * read: back to the physics for its next steps (transferred).
	 */
	buffers?: ArrayBuffer[];
	/** Query answer buffers read, back the same way. */
	answers?: ArrayBuffer[];
}

export type FPhysicsToGameLogicMessage =
	| { state: EPhysState.Ready; }
	| {
		state: EPhysState.Step;
		/** World generation; omitted by legacy peers. */
		epoch?: number;
		step: number;
		/**
		 * Highest spawn/teleport render version processed before this step.
		 * A watermark of command order, not per-body or mesh readiness.
		 */
		renderVersion?: number;
		/** The SDF sample installed before this step; null invalidates it. */
		sdfState?: FSdfAppliedState | null;
		bodyCount: number;
		/** BODY_STRIDE-wide float64 groups, see TransformProtocol. */
		bodies: ArrayBuffer;
		characterCount: number;
		/** CHARACTER_STRIDE-wide float64 groups, see TransformProtocol. */
		characters: ArrayBuffer;
		/**
		 * Flat [ownerA, ownerB, entered(0/1)] triples (owner ids are entity
		 * ids); null when nothing changed this step.
		 */
		overlaps: Int32Array<ArrayBuffer> | null;
		/** Command buffers the physics has read, back to the game logic. */
		buffers?: ArrayBuffer[] | null;
	}
	| {
		/**
		 * The answers to a batch's queries: `count` groups of
		 * QUERY_RESULT_STRIDE doubles (PhysicsCommandBuffer).
		 */
		state: EPhysState.QueryResult;
		count: number;
		results: Float64Array<ArrayBuffer>;
		buffers?: ArrayBuffer[] | null;
	}
	| { state: EPhysState.SyncAck; token: number; }
	| { state: EPhysState.Paused; token: number; }
	| { state: EPhysState.Failed; message: string; };

/** @deprecated Use FGameLogicToPhysicsMessage. */
export type { FGameLogicToPhysicsMessage as GameLogicToPhysicsMessage };

/** @deprecated Use FPhysicsToGameLogicMessage. */
export type { FPhysicsToGameLogicMessage as PhysicsToGameLogicMessage };

/** @deprecated Use FPhysicsShapeDescriptor. */
export type { FPhysicsShapeDescriptor as PhysicsShapeDescriptor };

/** @deprecated Use FCharacterMoveOptionsDescriptor. */
export type { FCharacterMoveOptionsDescriptor as CharacterMoveOptionsDescriptor };

/** @deprecated Use FMovementProfileDescriptor. */
export type { FMovementProfileDescriptor as MovementProfileDescriptor };

/** @deprecated Use FCharacterMoverDescriptor. */
export type { FCharacterMoverDescriptor as CharacterMoverDescriptor };

/** @deprecated Use FPhysicsWorldSettingsDescriptor. */
export type { FPhysicsWorldSettingsDescriptor as PhysicsWorldSettingsDescriptor };

/** @deprecated Use FPhysicsQuery. */
export type { FPhysicsQuery as PhysicsQuery };

/** @deprecated Use FShapeCastResult. */
export type { FShapeCastResult as ShapeCastResult };

/** @deprecated Use FProjectileSweepResult. */
export type { FProjectileSweepResult as ProjectileSweepResult };

/** @deprecated Use FPhysicsQueryResult. */
export type { FPhysicsQueryResult as PhysicsQueryResult };

/** @deprecated Use FPhysicsCommand. */
export type { FPhysicsCommand as PhysicsCommand };
