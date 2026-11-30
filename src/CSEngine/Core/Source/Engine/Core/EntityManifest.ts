// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FProbeLightingSource } from "../../Workers/Protocol/RenderGameLogicProtocol";
import type { FSdfSceneSource } from "../Scenes/SdfSceneCoordinates";
import type { CSInstaller } from "@cse/di";
import type { CComponent, TComponentConstructor } from "./Component";
import type { IEngineContext } from "./EngineContext";
import type { FQuatTuple } from "../Math/Quat";
import type { FVec3Tuple } from "../Math/Vec3";

/**
 * Data fields of a component class (everything that is not a method) - what a
 * manifest may set.
 */
export type TComponentProps<T> = Partial<{
	// eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
	[K in keyof T as T[K] extends Function ? never : K]: T[K];
}>;

/**
 * One "component to attach" entry of an entity. Use {@link Comp} to build it
 * with checked props.
 */
export interface FComponentManifest {
	type: TComponentConstructor;
	/** Property axes only; inherited from the scene, never the entity pose. */
	coordinateVersion?: 1 | 2;
	props?: Record<string, unknown>;
}

/**
 * Pose basis for a direct World.Spawn or EntityPool builder that omits
 * coordinateVersion. Scene files, catalogs and SDF documents that omit the
 * field stay on version 1.
 */
export const DefaultCoordinateVersion = 2 as const;

export interface FEntityManifest {
	name: string;
	/**
	 * Pose only. Omitted on a scene entity inherits the scene version.
	 * Omitted on a direct spawn or pool builder is
	 * {@link DefaultCoordinateVersion}. Explicit 1 is legacy Y-up.
	 */
	coordinateVersion?: 1 | 2;
	/**
	 * Stable within the scene asset. Required when placed through WorldData.
	 */
	localEntityId?: string;
	position?: FVec3Tuple;
	/** Omitted/true preserves the legacy identity pose. False has no pose. */
	hasTransform?: boolean;
	/** Quaternion (x, y, z, w). */
	rotation?: FQuatTuple;
	/** Per-axis scale. Omitted means 1, 1, 1. */
	scale?: FVec3Tuple;
	tags?: string[];
	/** Attached - and later visited by every lifecycle hook - in this order. */
	components: FComponentManifest[];
}

/**
 * Whether a scene takes the mouse (first or third person) or leaves the cursor
 * free (top-down, strategy).
 */
export type FCursorMode = "locked" | "free";

export interface FSceneManifest {
	id: string;
	name: string;
	description: string;
	/**
	 * Omitted or 1 is legacy Y-up. Version 2 authors scene data in Blender
	 * axes.
	 */
	coordinateVersion?: 1 | 2;
	gravity?: FVec3Tuple;
	/** Background colour, 0..1 rgb. */
	clearColor?: FVec3Tuple;
	probeLighting?: FProbeLightingSource;
	/**
	 * "free": the cursor stays visible (Esc opens the menu); "locked" (the
	 * default): the game takes the mouse.
	 */
	cursor?: FCursorMode;
	/**
	 * Which of the project's input manifests this scene plays with (its Id);
	 * omitted: the project's default.
	 */
	input?: string;
	/**
	 * The scene's own DI bindings: a child container of the game's, for as
	 * long as the scene is loaded.
	 */
	installer?: CSInstaller<IEngineContext>;
	/** The scene's SDF world (its baked base and how it is meshed). */
	sdf?: FSdfSceneSource;
	entities: FEntityManifest[];
}

/**
 * `Comp(RigidBody, { Mass: 2 })` - props are type-checked against the
 * component's own fields.
 */
export function Comp<T extends CComponent>(
	type: TComponentConstructor<T>,
	props?: TComponentProps<T>,
	options: Pick<FComponentManifest, "coordinateVersion"> = {},
): FComponentManifest {
	return props
		? { type, props: props as Record<string, unknown>, ...options }
		: { type, ...options };
}

/**
 * Shorthand for an entity entry; everything but the name and component list is
 * optional.
 */
export function Ent(
	name: string,
	components: FComponentManifest[],
	options: Omit<FEntityManifest, "name" | "components"> = {},
): FEntityManifest {
	return { name, components, ...options };
}

/** @deprecated Use TComponentProps. */
export type { TComponentProps as ComponentProps };

/** @deprecated Use FComponentManifest. */
export type { FComponentManifest as ComponentManifest };

/** @deprecated Use FEntityManifest. */
export type { FEntityManifest as EntityManifest };

/** @deprecated Use FSceneManifest. */
export type { FSceneManifest as SceneManifest };

/** @deprecated Use FCursorMode. */
export type { FCursorMode as CursorMode };
