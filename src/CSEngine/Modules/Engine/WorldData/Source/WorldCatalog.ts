import type { LevelSource, ScenePlacement, WorldEntityAddress, WorldSource } from "./Index.ts";
import {
	BlenderToLegacyRotation, BlenderToLegacyVector, LegacyToBlenderRotation, LegacyToBlenderVector,
} from "../../../../Core/Source/Engine/Math/WorldBasis.ts";

/** Stable IDs supplied by a scene's authoring metadata. */
export interface SceneIndexEntry {
	readonly id: string;
	readonly localEntityIds: readonly string[];
}

/** The subset of SceneManifest needed to index authored entity identities. */
export interface SceneIdentitySource {
	readonly id: string;
	readonly entities: readonly {
		readonly name: string;
		readonly localEntityId?: string;
	}[];
}

export interface WorldCatalogInput {
	/** Coordinate basis returned by lookups (1 by default for existing clients). */
	readonly coordinateVersion?: 1 | 2;
	readonly worlds: readonly WorldSource[];
	readonly levels: readonly LevelSource[];
	readonly scenes: readonly SceneIndexEntry[];
}

export interface WorldCatalog {
	readonly coordinateVersion?: 1 | 2;
	readonly version: 1;
	/** Placements returned by the catalog are expressed in runtime coordinates. */
	findPlacement(locationId: string, instanceId: string): Readonly<ScenePlacement> | undefined;
	findEntity(address: WorldEntityAddress): Readonly<ScenePlacement> | undefined;
	levelsOf(worldId: string): readonly string[] | undefined;
}

function CheckId( id: string | undefined, scope: string ): asserts id is string {
	if (typeof id !== "string" || !id || id.trim() !== id) {
		throw new Error(`${scope}: expected a nonempty ID without surrounding whitespace`);
	}
}

function AddUnique<T>( index: Map<string, T>, id: string, value: T, scope: string ): void {
	CheckId(id, scope);
	if (index.has(id)) {
		throw new Error(`${scope}: duplicate ID "${id}"`);
	}
	index.set(id, value);
}

/** Read authored IDs from a manifest without creating or inspecting components. */
export function BuildSceneIndex( scene: SceneIdentitySource ): SceneIndexEntry {
	CheckId(scene.id, "Scene index");
	const ids = new Map<string, true>();
	for (const { name, localEntityId } of scene.entities) {
		const scope = `Scene "${scene.id}" entity "${name}" localEntityId`;
		CheckId(localEntityId, scope);
		AddUnique(ids, localEntityId, true, scope);
	}
	return Object.freeze({
		id: scene.id,
		localEntityIds: Object.freeze([...ids.keys()]),
	});
}

function CopyPlacement(
	source: ScenePlacement, version: LevelSource["version"], target: 1 | 2,
): Readonly<ScenePlacement> {
	let position: ScenePlacement["position"] = [...source.position];
	let rotation: ScenePlacement["rotation"] = [...source.rotation];
	if (version !== target) {
		position = target === 2 ? LegacyToBlenderVector(position) : BlenderToLegacyVector(position);
		rotation = target === 2 ? LegacyToBlenderRotation(rotation) : BlenderToLegacyRotation(rotation);
	}
	return Object.freeze({
		id: source.id, sceneId: source.sceneId,
		position: Object.freeze(position), rotation: Object.freeze(rotation),
	});
}

/** Resolve references using authored metadata, without loading scene factories. */
export function CreateWorldCatalog( input: WorldCatalogInput ): WorldCatalog {
	const coordinateVersion = input.coordinateVersion ?? 1;
	if (coordinateVersion !== 1 && coordinateVersion !== 2) {
		throw new Error("Unsupported world catalog coordinate version");
	}
	const scenes = new Map<string, ReadonlyMap<string, true>>();
	for (const scene of input.scenes) {
		const entities = new Map<string, true>();
		for (const id of scene.localEntityIds) {
			AddUnique(entities, id, true, `Scene "${scene.id}" entity index`);
		}
		AddUnique(scenes, scene.id, entities, "Scene index");
	}

	const locations = new Map<string, ReadonlyMap<string, Readonly<ScenePlacement>>>();
	for (const location of [...input.worlds, ...input.levels]) {
		const instances = new Map<string, Readonly<ScenePlacement>>();
		for (const placement of location.instances) {
			const scope = `Location "${location.id}" instance "${placement.id}"`;
			if (!scenes.has(placement.sceneId)) {
				throw new Error(`${scope}: unknown scene "${placement.sceneId}"`);
			}
			AddUnique(instances, placement.id, CopyPlacement(placement, location.version, coordinateVersion), scope);
		}
		AddUnique(locations, location.id, instances, "Location index");
	}

	const levelIds = new Set(input.levels.map(({ id }) => id));
	const worldLevels = new Map<string, readonly string[]>();
	for (const world of input.worlds) {
		const references = new Map<string, true>();
		for (const id of world.levelIds) {
			if (!levelIds.has(id)) {
				throw new Error(`World "${world.id}": unknown level "${id}"`);
			}
			AddUnique(references, id, true, `World "${world.id}" level index`);
		}
		worldLevels.set(world.id, Object.freeze([...world.levelIds]));
	}

	const findPlacement = (locationId: string, instanceId: string) =>
		locations.get(locationId)?.get(instanceId);

	return Object.freeze({
		version: 1,
		coordinateVersion,
		findPlacement,
		findEntity(address: WorldEntityAddress) {
			const placement = findPlacement(address.locationId, address.instanceId);
			if (placement && scenes.get(placement.sceneId)?.has(address.localEntityId)) {
				return placement;
			}
			return undefined;
		},
		levelsOf: (worldId: string) => worldLevels.get(worldId),
	});
}
