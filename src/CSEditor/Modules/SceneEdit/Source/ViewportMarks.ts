// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { BlenderToLegacyExtents, BlenderToLegacyPoints } from "../../../../CSEngine/Core/Source/Engine/Math/WorldBasis";
import { ResolveMapMesh } from "../../../../CSEngine/Core/Source/Engine/Components/MapMeshSelection";
import { DefaultComponentDisplayName } from "../../../../CSEngine/Core/Source/Engine/Core/ComponentNames";
import { ERendMesh } from "../../../../CSEngine/Core/Source/Workers/Common/CommonEnums";
import type { FViewportShape, ViewportMark } from "./EditorViewport";
import type { TextEntity } from "./SceneText";
import { SceneWorldPose } from "./SceneWorldPose";

function verticesColor(value: unknown): [number, number, number] | undefined {
	return Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === "number" && Number.isFinite(n))
		? [value[0], value[1], value[2]] : undefined;
}

function ReadMapPrimitive(mesh: Record<string, unknown> | undefined, basis: number): FViewportShape | undefined {
	if (!mesh) return undefined;
	const size = verticesColor(mesh.size);
	if (mesh.shape === ERendMesh.Box && size) {
		return { Kind: "Box", Size: basis === 2 ? BlenderToLegacyExtents(size) : size };
	}
	if (mesh.shape === ERendMesh.Sphere && typeof mesh.diameter === "number") {
		return { Kind: "Sphere", Diameter: mesh.diameter };
	}
	if (mesh.shape === ERendMesh.Capsule && typeof mesh.radius === "number" && typeof mesh.height === "number") {
		return { Kind: "Capsule", Radius: mesh.radius, Height: mesh.height };
	}
	if (mesh.shape === ERendMesh.Cylinder && typeof mesh.diameter === "number" && typeof mesh.height === "number") {
		return { Kind: "Cylinder", Diameter: mesh.diameter, Height: mesh.height };
	}
	return undefined;
}

/** Top-view marks in viewport axes. Renderable map entities default to the runtime origin. */
export function BuildViewportMarks(entities: readonly TextEntity[]): ViewportMark[] {
	const marks: ViewportMark[] = [];
	for (const entity of entities) {
		if (!entity.Position && !entity.bMapEntity) continue;
		const world = SceneWorldPose(entities, entity);
		const renderer = entity.Components.find((component) => component.Kind === "comp"
			&& DefaultComponentDisplayName(component.Type) === "Mesh Renderer");
		const material = entity.Components.find((component) => component.Kind === "comp"
			&& DefaultComponentDisplayName(component.Type) === "Material");
		const model = renderer && (renderer.Props.Preset || renderer.Props.Model)
			? ResolveMapMesh(renderer.Props.Preset, renderer.Props.Model)
			: renderer?.Props.Mesh;
		const mesh = model && typeof model === "object" && !Array.isArray(model) ? model : undefined;
		const primitive = entity.bMapEntity
			? ReadMapPrimitive(mesh as Record<string, unknown> | undefined, renderer?.PreviewBasis ?? 2)
			: undefined;
		const raw = mesh?.shape === ERendMesh.Triangles && Array.isArray(mesh.vertices) ? mesh.vertices : undefined;
		const valid = raw && raw.length >= 9 && raw.length % 9 === 0 && raw.every((n) => typeof n === "number" && Number.isFinite(n));
		const componentColor = verticesColor(material?.Props.Color ?? renderer?.Props.Color);
		const vertices = valid && renderer?.PreviewBasis ? (renderer.PreviewBasis === 2 ? BlenderToLegacyPoints(raw as number[]) : [...raw as number[]]) : undefined;
		const bounds = vertices ? (() => {
			const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
			vertices.forEach((value, index) => { const axis = index % 3; min[axis] = Math.min(min[axis]!, value); max[axis] = Math.max(max[axis]!, value); });
			return { Center: min.map((value, axis) => (value + max[axis]!) / 2) as [number, number, number], Size: min.map((value, axis) => Math.max(0.01, max[axis]! - value)) as [number, number, number] };
		})() : undefined;
		const gltf = mesh?.shape === ERendMesh.Gltf && typeof mesh.rootUrl === "string" && typeof mesh.sceneFilename === "string"
			? { RootUrl: mesh.rootUrl, Filename: mesh.sceneFilename } : undefined;
		if (entity.bMapEntity && !primitive && !vertices && !gltf) continue;
		marks.push({
			Name: entity.Name,
			...(entity.Parent ? { Parent: entity.Parent } : {}),
			X: world.Position.X,
			Y: world.Position.Y,
			Z: world.Position.Z,
			...(entity.Size ? { Size: entity.Size } : {}),
			...(primitive ? { Shape: primitive } : {}),
			...(vertices ? { Triangles: vertices } : {}),
			...(bounds ? { ModelBounds: bounds } : {}),
			...(entity.Color ? { Color: entity.Color } : (vertices || primitive) && componentColor ? { Color: componentColor } : {}),
			...(gltf ? { Model: gltf } : {}),
			...(entity.Rotation || entity.Parent ? { Rotation: world.Rotation.ToTuple() } : {}),
			...(entity.Pending?.some((field) => field.Key === "rotation") ? { CanRotate: false } : {}),
		});
	}
	return marks;
}
