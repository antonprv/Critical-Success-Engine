// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FSdfEditInit } from "../Edits/SdfEdit";
import type { FSdfBaseDescriptor } from "../Field/BaseDescriptor";
import type { FSdfStandingOptions, FSdfStandingPlace } from "../Field/Standing";
import type { FSdfHit } from "../Field/SdfField";
import type { FSdfChunk } from "../Mesh/MeshChunks";
import type { FSdfVolumeData } from "../Engine/SdfVolumeData";
import type { FSdfGrassOptions } from "../Splats/GrassField";
import type { FSdfAabb } from "../Spatial/Aabb";

/** One bounded visual waiting for its permanent edit's render revision. */
export interface FSdfImpact {
	Epoch: number;
	Token: number;
	Bounds: FSdfAabb;
}

/**
 * The messages of the SDF worker: GameLogic sends it the game's edits and
 * questions, and it sends chunks straight to the render and physics workers
 * (no bulk data through GameLogic). A scene's chunks carry its epoch: a
 * worker drops what belongs to an older scene.
 */

/** Edits an SDF scene starts from, baked when the scene loads. */
export interface FSdfBakeSource {
	Edits: FSdfEditInit[];
	/** Height of a ground plane under them; none: no ground. */
	Ground?: number | null;
	/** The box to bake: min x, y, z, max x, y, z. */
	Bounds: [ number, number, number, number, number, number ];
	/** Sample spacing, world units. */
	Spacing: number;
}

/** What a scene says about its SDF world. */
export interface FSdfSceneDescriptor {
	/**
	 * The editor's build (an CSSdfBakedLayer saved file, by URL), edits to
	 * bake as the scene loads, or an analytic base without bounds (a
	 * fractal): old edits fold into a sparse layer over it, cells of
	 * `Spacing` (default 0.1).
	 */
	Base:
		| { Url: string; }
		| { Bake: FSdfBakeSource; }
		| { Analytic: FSdfBaseDescriptor; Spacing?: number; };
	/**
	 * The box the renderer's volume covers with an analytic base (it has
	 * no box of its own): min x, y, z, max x, y, z. Default 64 m around
	 * Start.
	 */
	VolumeBounds?: [ number, number, number, number, number, number ];
	/** Edits the game keeps before the oldest fold in. Default 32. */
	MaxEdits?: number;
	/**
	 * The world is meshed around a point this far ahead of the camera
	 * (default 0: the camera itself) - for a camera high above the ground.
	 */
	FocusAhead?: number;
	/**
	 * Where the world is meshed first, while the scene loads (default the
	 * origin): the scene's entities spawn once the chunks there are built,
	 * so nothing falls through ground that isn't in the physics yet.
	 */
	Start?: [ number, number, number ];
	/**
	 * Start on the surface (a fractal: nobody knows where its floor is): a
	 * place to stand near Start is found as the scene loads, meshed first,
	 * and told to the game (CSSdfClient.Start).
	 */
	StartOnSurface?: FSdfStandingOptions | true;
	/** Mesh tier: cell size (default 0.25), cells per chunk (16), radius. */
	CellSize?: number;
	ChunkCells?: number;
	Radius?: number;
	/**
	 * Levels of detail (FSdfMeshChunksOptions.Levels): past Radius chunks the
	 * cells double, up to this many levels. Default 1.
	 */
	Levels?: number;
	/**
	 * The physics takes the chunks of the levels below this (default 2):
	 * near enough to stand on; the far ones only cost it shapes.
	 */
	PhysicsLevels?: number;
	/** The chunks' collision layer and mask. Default 1 and all. */
	Layer?: number;
	Mask?: number;
	/**
	 * The sun's shadow map: the scene's meshes and the SDF world shadow each
	 * other. Default true.
	 */
	Shadows?: boolean;
	/**
	 * Texels along the longest side of the volume the renderer samples the
	 * base into (the dynamic edits' proxies and the meshes' occlusion read
	 * it); 0: none. Default 128.
	 */
	VolumeTexels?: number;
	/** Splat grass over the world's surface (needs the volume). */
	Grass?: FSdfGrassOptions;
}

/** How the renderer shows a scene's SDF world (null: there is none). */
export interface FSdfRenderSettings {
	Shadows: boolean;
	Grass?: FSdfGrassOptions;
	/** First mesh LOD drawn as splats (0: the whole formula surface). */
	PointLevel?: number;
}

export type FSdfQuery =
	| {
		Kind: "raycast";
		Origin: [ number, number, number ];
		Dir: [ number, number, number ];
		TMax: number;
	}
	| { Kind: "distance"; Point: [ number, number, number ]; }
	| {
		Kind: "standing";
		Near: [ number, number, number ];
		Options: FSdfStandingOptions;
	};

export interface FSdfDistanceResult {
	Distance: number;
	MaterialId: number;
}

export type FSdfQueryResult =
	| FSdfHit
	| FSdfDistanceResult
	| FSdfStandingPlace
	| null;

/** GameLogic -> SDF worker. */
export type FToSdfWorker =
	/** A new scene (null: none); the edits start empty. */
	| { Type: "load"; Epoch: number; Scene: FSdfSceneDescriptor | null; }
	| { Type: "set-paused"; Paused: boolean; Token?: number; }
	/** Once per game frame: the edits since the last one, and the focus. */
	| {
		Type: "tick";
		/** CSSdfEditList.TakeDelta; null: no edit changed. */
		Delta: ArrayBuffer | null;
		Focus: [ number, number, number ];
		/**
		 * The dynamic edits the physics feels (CSSdfDynamicEdits.PackedPhysics)
		 * when they changed since the last tick; else null.
		 */
		Dynamic: Float32Array | null;
		/** Identity and version of Dynamic; absent from legacy senders. */
		DynamicState?: FSdfDynamicState;
		Impacts?: FSdfImpact[];
	}
	| { Type: "query"; Id: number; Query: FSdfQuery; };

/** SDF worker -> GameLogic. */
export type FFromSdfWorker =
	| { Type: "pause-ready"; Token: number; }
	| { Type: "impact"; Epoch: number; Token: number; }
	| {
		Type: "loaded";
		Epoch: number;
		Error: string | null;
		/** Where the scene starts after all (StartOnSurface's find). */
		Start?: [ number, number, number ] | null;
	}
	/** The first time every chunk around the focus has been meshed. */
	| { Type: "meshed"; Epoch: number; }
	| { Type: "result"; Id: number; Result: FSdfQueryResult; };

/** SDF worker -> render worker. */
export type FSdfToRender =
	| {
		Type: "impact";
		Epoch: number;
		Token: number;
		/** The host's version after applying this tick's delta and folds. */
		Version: number;
		Keys: string[];
	}
	/** A new scene: drop every chunk of the old one. */
	| { Type: "begin"; Epoch: number; Settings: FSdfRenderSettings | null; }
	/** FIFO barrier after the first area's chunks and collision acks. */
	| { Type: "meshed"; Epoch: number; }
	| {
		Type: "chunks";
		Epoch: number;
		Built: FSdfRenderChunk[];
		Removed: string[];
	}
	/** The world sampled into a volume (again after edits changed it). */
	| { Type: "volume"; Epoch: number; Volume: FSdfVolumeData; }
	/** All changed partitions of one field revision, applied in one task. */
	| { Type: "volumes"; Epoch: number; Volumes: FSdfVolumeData[]; };

/** The basis tag describes vertex positions and normals. Keys and Coord
 * still identify the mesher's spatial grid. */
export interface FSdfRenderChunk extends FSdfChunk {
	Basis?: "blender";
}

/** A chunk as the physics needs it: its triangles. */
export interface FSdfPhysicsChunk {
	Key: string;
	/** Omitted by legacy senders whose vertices use Y-up coordinates. */
	Basis?: "blender";
	Positions: Float32Array;
	Indices: Uint16Array;
}

/** The exact authored sample used by one dynamic collision remesh. */
export interface FSdfDynamicState {
	Version: number;
	/** Stable authored IDs, in the same order as the packed edits. */
	Ids: Uint32Array;
	/** DYNAMIC_EDIT_FLOATS floats per physical edit. */
	Data: Float32Array;
}

/** A sample installed in this SDF scene's physics world. */
export interface FSdfAppliedState extends FSdfDynamicState {
	Epoch: number;
}

/** SDF worker -> physics worker. */
export type FSdfToPhysics =
	/** A new scene: drop every chunk of the old one. */
	| { Type: "begin"; Epoch: number; Layer: number; Mask: number; }
	| {
		Type: "chunks";
		Epoch: number;
		Built: FSdfPhysicsChunk[];
		Removed: string[];
		/** A complete moving surface: apply every replacement between steps. */
		Atomic?: boolean;
		/** The immutable sample that produced this complete moving surface. */
		DynamicState?: FSdfDynamicState;
	};

/** Physics worker -> SDF worker. */
export type FPhysicsToSdf =
	/** Its world was recreated (a scene load): send every chunk again. */
	| { Type: "reset"; }
	/**
	 * A "chunks" message is in its world (what paces the chunks of moving
	 * edits).
	 */
	| { Type: "taken"; Epoch: number; };

/** Sent only after the cooperative render queue applies every target chunk. */
export interface FRenderToSdf {
	Type: "impact";
	Epoch: number;
	Token: number;
}

/** @deprecated Use FSdfImpact. */
export type SdfImpact = FSdfImpact;

/** @deprecated Use FSdfBakeSource. */
export type SdfBakeSource = FSdfBakeSource;

/** @deprecated Use FSdfSceneDescriptor. */
export type SdfSceneDescriptor = FSdfSceneDescriptor;

/** @deprecated Use FSdfRenderSettings. */
export type SdfRenderSettings = FSdfRenderSettings;

/** @deprecated Use FSdfQuery. */
export type SdfQuery = FSdfQuery;

/** @deprecated Use FSdfDistanceResult. */
export type SdfDistanceResult = FSdfDistanceResult;

/** @deprecated Use FSdfQueryResult. */
export type SdfQueryResult = FSdfQueryResult;

/** @deprecated Use FToSdfWorker. */
export type ToSdfWorker = FToSdfWorker;

/** @deprecated Use FFromSdfWorker. */
export type FromSdfWorker = FFromSdfWorker;

/** @deprecated Use FSdfToRender. */
export type SdfToRender = FSdfToRender;

/** @deprecated Use FSdfRenderChunk. */
export type SdfRenderChunk = FSdfRenderChunk;

/** @deprecated Use FSdfPhysicsChunk. */
export type SdfPhysicsChunk = FSdfPhysicsChunk;

/** @deprecated Use FSdfDynamicState. */
export type SdfDynamicState = FSdfDynamicState;

/** @deprecated Use FSdfAppliedState. */
export type SdfAppliedState = FSdfAppliedState;

/** @deprecated Use FSdfToPhysics. */
export type SdfToPhysics = FSdfToPhysics;

/** @deprecated Use FPhysicsToSdf. */
export type PhysicsToSdf = FPhysicsToSdf;

/** @deprecated Use FRenderToSdf. */
export type RenderToSdf = FRenderToSdf;
