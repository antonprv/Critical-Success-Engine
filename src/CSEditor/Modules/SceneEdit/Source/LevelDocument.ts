// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSSceneAssetStore, type FSceneOutlineEntity } from "./SceneAssets";
import { CSSceneCopyStore } from "./SceneCopies";
import type { CSSceneEditorSession } from "./Session";

/** One scene placed in a location. The same scene may appear more than once. */
export interface FScenePlacementRecord {
	Id: string;
	SceneId: string;
	Position: readonly [number, number, number];
	Rotation: readonly [number, number, number, number];
}

/** Version 1 location text. This reader does not load the referenced scene. */
export interface FLevelDocument {
	Version: 1;
	Id: string;
	Instances: readonly FScenePlacementRecord[];
}

/** Version 1 world text. Level ids are references, not opened documents. */
export interface FWorldDocument extends FLevelDocument {
	LevelIds: readonly string[];
}

export type TLocationDocumentReadResult<T> = { Document: T; } | { Diagnostic: string; };

const LevelFields = ["version", "id", "instances"];
const PlacementFields = ["id", "sceneId", "position", "rotation"];

/** Read a level file. Unknown fields and any version other than 1 are refused. */
export function ReadLevelDocument(text: string, path = ".cselevel"): TLocationDocumentReadResult<FLevelDocument> {
	const source = ReadObject(text, path, LevelFields);
	if (typeof source === "string") return { Diagnostic: source };
	const location = ReadLocation(source, path);
	if (typeof location === "string") return { Diagnostic: location };
	return { Document: location };
}

/** Read a world file. A level file that carries levelIds is not a world. */
export function ReadWorldDocument(text: string, path = ".cseworld"): TLocationDocumentReadResult<FWorldDocument> {
	const source = ReadObject(text, path, [...LevelFields, "levelIds"]);
	if (typeof source === "string") return { Diagnostic: source };
	const location = ReadLocation(source, path);
	if (typeof location === "string") return { Diagnostic: location };
	const levelIds = ReadIds(source["levelIds"], `${path}.levelIds`);
	if (typeof levelIds === "string") return { Diagnostic: levelIds };
	return { Document: { ...location, LevelIds: levelIds } };
}

/** The open location. Selecting an instance does not load its scene. */
export class CSLevelSession {
	public Document: FLevelDocument | FWorldDocument | null = null;
	public Diagnostic = "";
	public SelectedInstance = "";

	public OpenLevel(text: string): boolean {
		return this.StoreInternal(ReadLevelDocument(text));
	}

	public OpenWorld(text: string): boolean {
		return this.StoreInternal(ReadWorldDocument(text));
	}

	public LevelIds(): readonly string[] {
		const document = this.Document;
		return document && "LevelIds" in document ? document.LevelIds : [];
	}

	public SelectInstance(instanceId: string): boolean {
		if (!this.Document?.Instances.some((instance) => instance.Id === instanceId)) return false;
		this.SelectedInstance = instanceId;
		return true;
	}

	/** Location and instance only. The entity id still belongs to the scene copy. */
	public Address(): { LocationId: string; InstanceId: string; } | null {
		if (!this.Document || !this.SelectedInstance) return null;
		return { LocationId: this.Document.Id, InstanceId: this.SelectedInstance };
	}

	/** Restores the scene copy for the selected instance. A missing copy leaves the session. */
	public OpenCopy(copies: CSSceneCopyStore, session: CSSceneEditorSession): boolean {
		const address = this.Address();
		if (!address) return false;
		return copies.Load(session, address.LocationId, address.InstanceId);
	}

	/** Lists every placement without opening it. A stored copy wins over the shared scene. */
	public Outline(copies: CSSceneCopyStore, assets: CSSceneAssetStore): { InstanceId: string; SceneId: string; Source: "copy" | "asset" | "missing"; Entities: FSceneOutlineEntity[]; }[] | null {
		const document = this.Document;
		if (!document) return null;
		return document.Instances.map((instance) => {
			const copy = copies.Outline(document.Id, instance.Id);
			if (copy) return { InstanceId: instance.Id, SceneId: instance.SceneId, Source: "copy" as const, Entities: copy };
			const shared = assets.Outline(instance.SceneId);
			if (!shared) return { InstanceId: instance.Id, SceneId: instance.SceneId, Source: "missing" as const, Entities: [] };
			return { InstanceId: instance.Id, SceneId: instance.SceneId, Source: "asset" as const, Entities: shared };
		});
	}

	private StoreInternal(read: TLocationDocumentReadResult<FLevelDocument>): boolean {
		if ("Diagnostic" in read) {
			this.Diagnostic = read.Diagnostic;
			return false;
		}
		this.Document = read.Document;
		this.Diagnostic = "";
		this.SelectedInstance = "";
		return true;
	}
}

function ReadObject(text: string, path: string, fields: readonly string[]): Record<string, unknown> | string {
	let value: unknown;
	try { value = JSON.parse(text); }
	catch { return `${path}: invalid JSON`; }
	if (!value || typeof value !== "object" || Array.isArray(value)) return `${path}: expected an object`;
	const source = value as Record<string, unknown>;
	if (source["version"] !== 1) return `${path}.version: expected version 1`;
	for (const key of Object.keys(source)) {
		if (!fields.includes(key)) return `${path}.${key}: unsupported source field`;
	}
	return source;
}

function ReadLocation(source: Record<string, unknown>, path: string): FLevelDocument | string {
	const id = ReadId(source["id"], `${path}.id`);
	if ("Diagnostic" in id) return id.Diagnostic;
	const instances = ReadInstances(source["instances"], `${path}.instances`);
	if (typeof instances === "string") return instances;
	return { Version: 1, Id: id.Id, Instances: instances };
}

function ReadId(value: unknown, path: string): { Id: string; } | { Diagnostic: string; } {
	if (typeof value !== "string" || value.length === 0 || value.trim() !== value) {
		return { Diagnostic: `${path}: expected a nonempty ID without surrounding whitespace` };
	}
	return { Id: value };
}

function ReadIds(value: unknown, path: string): readonly string[] | string {
	if (!Array.isArray(value)) return `${path}: expected an array`;
	const ids: string[] = [];
	const seen = new Set<string>();
	for (let index = 0; index < value.length; index += 1) {
		const read = ReadId(value[index], `${path}[${index}]`);
		if ("Diagnostic" in read) return read.Diagnostic;
		if (seen.has(read.Id)) return `${path}: duplicate ID "${read.Id}"`;
		seen.add(read.Id);
		ids.push(read.Id);
	}
	return ids;
}

function ReadInstances(value: unknown, path: string): readonly FScenePlacementRecord[] | string {
	if (!Array.isArray(value)) return `${path}: expected an array`;
	const instances: FScenePlacementRecord[] = [];
	const seen = new Set<string>();
	for (let index = 0; index < value.length; index += 1) {
		const placement = ReadPlacement(value[index], `${path}[${index}]`);
		if (typeof placement === "string") return placement;
		if (seen.has(placement.Id)) return `${path}: duplicate ID "${placement.Id}"`;
		seen.add(placement.Id);
		instances.push(placement);
	}
	return instances;
}

function ReadPlacement(value: unknown, path: string): FScenePlacementRecord | string {
	if (!value || typeof value !== "object" || Array.isArray(value)) return `${path}: expected an object`;
	const record = value as Record<string, unknown>;
	for (const key of Object.keys(record)) {
		if (!PlacementFields.includes(key)) return `${path}.${key}: unsupported placement field`;
	}
	const id = ReadId(record["id"], `${path}.id`);
	if ("Diagnostic" in id) return id.Diagnostic;
	const sceneId = ReadId(record["sceneId"], `${path}.sceneId`);
	if ("Diagnostic" in sceneId) return sceneId.Diagnostic;
	const position = ReadNumbers(record["position"], 3, `${path}.position`);
	if (typeof position === "string") return position;
	const rotation = ReadNumbers(record["rotation"], 4, `${path}.rotation`);
	if (typeof rotation === "string") return rotation;
	const px = position[0];
	const py = position[1];
	const pz = position[2];
	const qx = rotation[0];
	const qy = rotation[1];
	const qz = rotation[2];
	const qw = rotation[3];
	if (px === undefined || py === undefined || pz === undefined) return `${path}.position: expected 3 finite numbers`;
	if (qx === undefined || qy === undefined || qz === undefined || qw === undefined) return `${path}.rotation: expected 4 finite numbers`;
	const length = Math.hypot(qx, qy, qz, qw);
	if (Math.abs(length - 1) > 1e-5) return `${path}.rotation: expected a unit quaternion`;
	return {
		Id: id.Id,
		SceneId: sceneId.Id,
		Position: [px, py, pz],
		Rotation: [qx, qy, qz, qw],
	};
}

function ReadNumbers(value: unknown, length: number, path: string): readonly number[] | string {
	if (!Array.isArray(value) || value.length !== length) return `${path}: expected ${length} finite numbers`;
	const numbers: number[] = [];
	for (const item of value) {
		if (typeof item !== "number" || !Number.isFinite(item)) return `${path}: expected ${length} finite numbers`;
		numbers.push(item);
	}
	return numbers;
}

/** @deprecated Use FScenePlacementRecord. */
export type { FScenePlacementRecord as PlacementRecord };

/** @deprecated Use FLevelDocument. */
export type { FLevelDocument as LevelDocument };

/** @deprecated Use FWorldDocument. */
export type { FWorldDocument as WorldDocument };

/** @deprecated Use TLocationDocumentReadResult. */
export type { TLocationDocumentReadResult as DocumentRead };

/** @deprecated Use CSLevelSession. */
export { CSLevelSession as LevelSession };
