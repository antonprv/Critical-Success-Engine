// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { ProbeLightingSource } from "../../Workers/Protocol/RenderGameLogicProtocol";
import type { SdfSceneSource } from "../Scenes/SdfSceneCoordinates";
import type { CSInstaller } from "@cse/di";
import type { Component, ComponentConstructor } from "./Component";
import type { EngineContext } from "./EngineContext";
import type { QuatTuple } from "../Math/Quat";
import type { Vec3Tuple } from "../Math/Vec3";

/**
 * Data fields of a component class (everything that is not a method) - what a
 * manifest may set.
 */
export type ComponentProps<T> = Partial<{
	// eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
	[K in keyof T as T[K] extends Function ? never : K]: T[K];
}>;

/**
 * One "component to attach" entry of an entity. Use {@link Comp} to build it
 * with checked props.
 */
export interface ComponentManifest {
	type: ComponentConstructor;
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

export interface EntityManifest {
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
	position?: Vec3Tuple;
	/** Quaternion (x, y, z, w). */
	rotation?: QuatTuple;
	tags?: string[];
	/** Attached - and later visited by every lifecycle hook - in this order. */
	components: ComponentManifest[];
}

/**
 * Whether a scene takes the mouse (first or third person) or leaves the cursor
 * free (top-down, strategy).
 */
export type CursorMode = "locked" | "free";

export interface SceneManifest {
	id: string;
	name: string;
	description: string;
	/**
	 * Omitted or 1 is legacy Y-up. Version 2 authors scene data in Blender
	 * axes.
	 */
	coordinateVersion?: 1 | 2;
	gravity?: Vec3Tuple;
	/** Background colour, 0..1 rgb. */
	clearColor?: Vec3Tuple;
	probeLighting?: ProbeLightingSource;
	/**
	 * "free": the cursor stays visible (Esc opens the menu); "locked" (the
	 * default): the game takes the mouse.
	 */
	cursor?: CursorMode;
	/**
	 * Which of the project's input manifests this scene plays with (its Id);
	 * omitted: the project's default.
	 */
	input?: string;
	/**
	 * The scene's own DI bindings: a child container of the game's, for as
	 * long as the scene is loaded.
	 */
	installer?: CSInstaller<EngineContext>;
	/** The scene's SDF world (its baked base and how it is meshed). */
	sdf?: SdfSceneSource;
	entities: EntityManifest[];
}

/**
 * `Comp(RigidBody, { Mass: 2 })` - props are type-checked against the
 * component's own fields.
 */
export function Comp<T extends Component>(
	type: ComponentConstructor<T>,
	props?: ComponentProps<T>,
	options: Pick<ComponentManifest, "coordinateVersion"> = {},
): ComponentManifest {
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
	components: ComponentManifest[],
	options: Omit<EntityManifest, "name" | "components"> = {},
): EntityManifest {
	return { name, components, ...options };
}
