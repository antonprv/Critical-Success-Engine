/** An address used by saves and tools independently of the loaded entities. */
export interface FWorldEntityAddress {
	locationId: string;
	instanceId: string;
	localEntityId: string;
}

export interface FScenePlacement {
	id: string;
	sceneId: string;
	position: readonly [number, number, number];
	rotation: readonly [number, number, number, number];
}

export interface FTransitionAnchorSource {
	readonly id: string;
	readonly position: readonly [number, number, number];
	readonly radius: number;
}

export interface FLevelSource {
	/** Version 1 uses legacy Y-up coordinates. Version 2 uses Blender Z-up coordinates. */
	version: 1 | 2;
	id: string;
	instances: readonly FScenePlacement[];
	anchors?: readonly FTransitionAnchorSource[];
}

export interface FWorldSource extends FLevelSource {
	levelIds: readonly string[];
}

export {
	BuildSceneIndex,
	CreateWorldCatalog,
	type FSceneIdentitySource,
	type FSceneIndexEntry,
	type IWorldCatalog,
	type FWorldCatalogInput,
} from "./WorldCatalog.ts";

function RecordAt( value: unknown, path: string ): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw new Error(`${path}: expected an object`);
	}
	return value as Record<string, unknown>;
}

function IdAt( value: unknown, path: string ): string {
	if (typeof value !== "string" || value.length === 0 || value.trim() !== value) {
		throw new Error(`${path}: expected a nonempty ID without surrounding whitespace`);
	}
	return value;
}

function ListAt( value: unknown, path: string ): unknown[] {
	if (!Array.isArray(value)) {
		throw new Error(`${path}: expected an array`);
	}
	return value;
}

function NumbersAt( value: unknown, length: number, path: string ): number[] {
	const numbers = ListAt(value, path);
	if (numbers.length !== length || !numbers.every(Number.isFinite)) {
		throw new Error(`${path}: expected ${length} finite numbers`);
	}
	return numbers as number[];
}

function Unique<T>( items: readonly T[], key: (item: T) => string, path: string ): readonly T[] {
	const seen = new Set<string>();
	for (const item of items) {
		const id = key(item);
		if (seen.has(id)) {
			throw new Error(`${path}: duplicate ID "${id}"`);
		}
		seen.add(id);
	}
	return items;
}

function ParsePlacement( value: unknown, path: string ): FScenePlacement {
	const record = RecordAt(value, path);
	for (const key of Object.keys(record)) {
		if (!["id", "sceneId", "position", "rotation"].includes(key)) {
			throw new Error(`${path}.${key}: unsupported placement field`);
		}
	}
	const [x, y, z] = NumbersAt(record["position"], 3, `${path}.position`);
	const [qx, qy, qz, qw] = NumbersAt(record["rotation"], 4, `${path}.rotation`);
	if (Math.abs(Math.hypot(qx!, qy!, qz!, qw!) - 1) > 1e-5) {
		throw new Error(`${path}.rotation: expected a unit quaternion`);
	}
	return {
		id: IdAt(record["id"], `${path}.id`),
		sceneId: IdAt(record["sceneId"], `${path}.sceneId`),
		position: [x!, y!, z!],
		rotation: [qx!, qy!, qz!, qw!],
	};
}

function ReadSource( text: string, path: string, fields: readonly string[] ): Record<string, unknown> {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch (cause) {
		throw new Error(`${path}: invalid JSON`, { cause });
	}
	const source = RecordAt(value, path);
	if (source["version"] !== 1 && source["version"] !== 2) {
		throw new Error(`${path}.version: expected version 1 or 2`);
	}
	for (const key of Object.keys(source)) {
		if (!fields.includes(key)) {
			throw new Error(`${path}.${key}: unsupported source field`);
		}
	}
	return source;
}

function ParseAnchor( value: unknown, path: string ): FTransitionAnchorSource {
	const record = RecordAt(value, path);
	for (const key of Object.keys(record)) {
		if (!["id", "position", "radius"].includes(key)) {
			throw new Error(`${path}.${key}: unsupported anchor field`);
		}
	}
	const radius = record["radius"];
	if (typeof radius !== "number" || !Number.isFinite(radius) || radius <= 0) {
		throw new Error(`${path}.radius: expected a positive finite number`);
	}
	const [x, y, z] = NumbersAt(record["position"], 3, `${path}.position`);
	return { id: IdAt(record["id"], `${path}.id`), position: [x!, y!, z!], radius };
}

function ReadLocation( source: Record<string, unknown>, path: string ): FLevelSource {
	const itemsPath = `${path}.instances`;
	const anchorsPath = `${path}.anchors`;
	const anchors = "anchors" in source ? Unique(
		ListAt(source["anchors"], anchorsPath).map(
			(item, index) => ParseAnchor(item, `${anchorsPath}[${index}]`),
		),
		(item) => item.id, anchorsPath,
	) : undefined;
	return {
		version: source["version"] as FLevelSource["version"],
		id: IdAt(source["id"], `${path}.id`),
		...(anchors && { anchors }),
		instances: Unique(
			ListAt(source["instances"], itemsPath).map(
				(item, index) => ParsePlacement(item, `${itemsPath}[${index}]`),
			),
			(item) => item.id,
			itemsPath,
		),
	};
}

const LocationFields = ["version", "id", "instances", "anchors"];

/** Decode an authoring level without invoking scene code or converting its coordinates. */
export function ReadLevelSource( text: string, path = ".cselevel" ): FLevelSource {
	return ReadLocation(ReadSource(text, path, LocationFields), path);
}

/** Decode an authoring world and its referenced locations. */
export function ReadWorldSource( text: string, path = ".cseworld" ): FWorldSource {
	const source = ReadSource(text, path, [...LocationFields, "levelIds"]);
	const levelsPath = `${path}.levelIds`;
	return {
		...ReadLocation(source, path),
		levelIds: Unique(
			ListAt(source["levelIds"], levelsPath).map(
				(id, index) => IdAt(id, `${levelsPath}[${index}]`),
			),
			(id) => id,
			levelsPath,
		),
	};
}

/** @deprecated Use FWorldEntityAddress. */
export type { FWorldEntityAddress as WorldEntityAddress };

/** @deprecated Use FScenePlacement. */
export type { FScenePlacement as ScenePlacement };

/** @deprecated Use FTransitionAnchorSource. */
export type { FTransitionAnchorSource as TransitionAnchorSource };

/** @deprecated Use FLevelSource. */
export type { FLevelSource as LevelSource };

/** @deprecated Use FWorldSource. */
export type { FWorldSource as WorldSource };
