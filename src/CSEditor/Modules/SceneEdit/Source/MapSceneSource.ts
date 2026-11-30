import {
	ReadMapDocument, type FMapComponent,
} from "../../../../CSEngine/Core/Source/Engine/Scenes/MapDocument";
import {
	BlenderToLegacyExtents, BlenderToLegacyRotation, BlenderToLegacyVector,
	LegacyToBlenderExtents, LegacyToBlenderRotation, LegacyToBlenderVector,
} from "../../../../CSEngine/Core/Source/Engine/Math/WorldBasis";
import type { FInspectorJsonValue } from "../../Inspector/Source/Expose";
import { IsUnitQuaternion } from "./Orientation";
import type { FTextComponent, FTextEntity } from "./SceneText";

export function IsMapPath(path: string): boolean {
	return path.startsWith("Content/") && /\.csemap$/i.test(path);
}

function ProjectComponent(component: FMapComponent, basis: 1 | 2): FTextComponent {
	const props = component.props as Record<string, FInspectorJsonValue>;
	const fields = props.Fields;
	if (component.type === "CSharpComponent" && typeof props.Class === "string"
		&& fields && typeof fields === "object" && !Array.isArray(fields)) {
		return { Kind: "csharp", Type: props.Class, Props: fields };
	}
	return { Kind: "comp", Type: component.type, Props: props, PreviewBasis: component.coordinateVersion ?? basis };
}

function ReadScale(value: unknown, native: boolean): [number, number, number] {
	if (!Array.isArray(value) || value.length !== 3
		|| !value.every((item) => typeof item === "number" && Number.isFinite(item) && item > 0)) {
		return [1, 1, 1];
	}
	const scale = value as [number, number, number];
	return native ? BlenderToLegacyExtents(scale) : scale;
}

function WriteScale(scale: [number, number, number] | undefined, native: boolean): [number, number, number] | undefined {
	if (!scale || scale.some((value) => !Number.isFinite(value) || value <= 0)) return undefined;
	const authored = native ? LegacyToBlenderExtents(scale) : [...scale] as [number, number, number];
	return authored.every((value) => value === 1) ? undefined : authored;
}

/** Projects the map into the existing inspector and viewport scene model. */
export function ReadMapSceneSource(text: string): { Entities: FTextEntity[] } | { Error: string } {
	try {
		const map = ReadMapDocument(text);
		const basis = map.coordinateVersion ?? 1;
		return {
			Entities: map.entities.map((entity) => {
				const bNativePose = (entity.coordinateVersion ?? basis) === 2;
				return {
					bMapEntity: true,
					LocalId: entity.localEntityId,
					Name: entity.name,
					...(entity.hasTransform !== undefined ? { bHasTransform: entity.hasTransform } : {}),
					...(entity.position ? { Position: bNativePose ? BlenderToLegacyVector(entity.position) : entity.position } : {}),
					...(entity.rotation ? { Rotation: bNativePose ? BlenderToLegacyRotation(entity.rotation) : entity.rotation } : {}),
					...(entity.hasTransform !== false ? { Scale: ReadScale(entity.scale, bNativePose) } : {}),
					Components: entity.components.map((component) => ProjectComponent(component, basis)),
				};
			}),
		};
	} catch (error) {
		return { Error: (error as Error).message };
	}
}

function WriteComponent(component: FTextComponent, previous: FMapComponent | undefined, basis: 1 | 2): FMapComponent {
	if (component.Kind === "csharp") {
		return { ...previous, type: "CSharpComponent", props: { ...previous?.props, Class: component.Type, Fields: component.Props } };
	}
	if (component.Kind !== "comp") throw new Error("Invalid component kind.");
	const version = component.PreviewBasis ?? basis;
	return {
		...previous,
		type: component.Type,
		props: component.Props,
		...(version !== basis ? { coordinateVersion: version } : {}),
	};
}

/** Applies editor fields while retaining map-level and entity-level metadata. */
export function PatchMapSceneSource(text: string, current: unknown): { Text: string } | { Error: string } {
	try {
		const map = ReadMapDocument(text);
		if (!Array.isArray(current)) throw new Error("Choose the scene entities before saving.");
		const basis = map.coordinateVersion ?? 1;
		const byId = new Map(map.entities.map((entity) => [entity.localEntityId, entity]));
		const byName = new Map(map.entities.map((entity) => [entity.name, entity]));
		const used = new Set(byId.keys());
		const entities = (current as FTextEntity[]).map((entity) => {
			if (!entity || !Array.isArray(entity.Components) || typeof entity.Name !== "string"
				|| entity.Parent || entity.Helper || entity.Pending || entity.Size || entity.Color) {
				throw new Error("A scene entity contains fields that cannot be saved to a map.");
			}
			const previous = entity.LocalId ? byId.get(entity.LocalId) : byName.get(entity.Name);
			let localEntityId = entity.LocalId ?? previous?.localEntityId;
			if (localEntityId === undefined) {
				const base = entity.Name.trim();
				localEntityId = base;
				for (let suffix = 2; used.has(localEntityId); suffix++) localEntityId = `${base}-${suffix}`;
				used.add(localEntityId);
			}
			if (entity.Position && (!Array.isArray(entity.Position) || entity.Position.length !== 3
				|| !entity.Position.every(Number.isFinite))) throw new Error("Position must be a finite vector.");
			if (entity.Rotation && (!Array.isArray(entity.Rotation) || !IsUnitQuaternion(entity.Rotation))) {
				throw new Error("Rotation must be a unit quaternion.");
			}
			const hasTransform = entity.bHasTransform;
			if (hasTransform !== undefined && typeof hasTransform !== "boolean") throw new Error("Invalid Transform presence.");
			if (hasTransform === false && (entity.Position !== undefined || entity.Rotation !== undefined || entity.Scale !== undefined)) {
				throw new Error("An entity without Transform cannot contain a pose.");
			}
			const bNativePose = (previous?.coordinateVersion ?? basis) === 2;
			const carried = { ...previous };
			delete carried.scale;
			if (hasTransform === undefined) delete carried.hasTransform;
			const scale = WriteScale(entity.Scale, bNativePose);
			return {
				...carried,
				...(hasTransform !== undefined ? { hasTransform } : {}),
				localEntityId,
				name: entity.Name,
				position: entity.Position && bNativePose ? LegacyToBlenderVector(entity.Position) : entity.Position,
				rotation: entity.Rotation && bNativePose ? LegacyToBlenderRotation(entity.Rotation) : entity.Rotation,
				...(scale ? { scale } : {}),
				components: entity.Components.map((component, index) => {
					const before = previous?.components[index];
					const type = component.Kind === "csharp" ? "CSharpComponent" : component.Type;
					return WriteComponent(component, before?.type === type ? before : undefined, basis);
				}),
			};
		});
		const updatedMap = { ...map, entities };
		if (JSON.stringify(updatedMap) === JSON.stringify(map)) return { Text: text };
		const updated = JSON.stringify(updatedMap, null, 2);
		ReadMapDocument(updated);
		return { Text: `${updated}\n` };
	} catch (error) {
		return { Error: (error as Error).message };
	}
}
