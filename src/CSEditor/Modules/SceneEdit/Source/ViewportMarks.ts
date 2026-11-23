// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { BlenderToLegacyPoints } from "../../../../CSEngine/Core/Source/Engine/Math/WorldBasis";
import { RendMesh } from "../../../../CSEngine/Core/Source/Workers/Common/CommonEnums";
import type { ViewportMark } from "./EditorViewport";
import type { TextEntity } from "./SceneText";
import { SceneWorldPose } from "./SceneWorldPose";

function verticesColor(value: unknown): [number, number, number] | undefined {
	return Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === "number" && Number.isFinite(n))
		? [value[0], value[1], value[2]] : undefined;
}

/** Top-view marks. X is east, Y is up, Z is north. Entities without a position are omitted. */
export function BuildViewportMarks(entities: readonly TextEntity[]): ViewportMark[] {
	const marks: ViewportMark[] = [];
	for (const entity of entities) {
		if (!entity.Position) continue;
		const world = SceneWorldPose(entities, entity);
		const renderer = entity.Components.find((component) => component.Type === "MeshRenderer");
		const model = renderer?.Props.Mesh;
		const mesh = model && typeof model === "object" && !Array.isArray(model) ? model : undefined;
		const raw = mesh?.shape === RendMesh.Triangles && Array.isArray(mesh.vertices) ? mesh.vertices : undefined;
		const valid = raw && raw.length >= 9 && raw.length % 9 === 0 && raw.every((n) => typeof n === "number" && Number.isFinite(n));
		const triangleColor = verticesColor(renderer?.Props.Color);
		const vertices = valid && renderer?.PreviewBasis ? (renderer.PreviewBasis === 2 ? BlenderToLegacyPoints(raw as number[]) : [...raw as number[]]) : undefined;
		const bounds = vertices ? (() => {
			const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
			vertices.forEach((value, index) => { const axis = index % 3; min[axis] = Math.min(min[axis]!, value); max[axis] = Math.max(max[axis]!, value); });
			return { Center: min.map((value, axis) => (value + max[axis]!) / 2) as [number, number, number], Size: min.map((value, axis) => Math.max(0.01, max[axis]! - value)) as [number, number, number] };
		})() : undefined;
		marks.push({
			Name: entity.Name,
			...(entity.Parent ? { Parent: entity.Parent } : {}),
			X: world.Position.X,
			Y: world.Position.Y,
			Z: world.Position.Z,
			...(entity.Size ? { Size: entity.Size } : {}),
			...(vertices ? { Triangles: vertices } : {}),
			...(bounds ? { ModelBounds: bounds } : {}),
			...(entity.Color ? { Color: entity.Color } : vertices && triangleColor ? { Color: triangleColor } : {}),
			...(mesh && mesh.shape === RendMesh.Gltf && typeof mesh.rootUrl === "string" && typeof mesh.sceneFilename === "string"
				? { Model: { RootUrl: mesh.rootUrl, Filename: mesh.sceneFilename } } : {}),
			...(entity.Rotation || entity.Parent ? { Rotation: world.Rotation.ToTuple() } : {}),
			...(entity.Pending?.some((field) => field.Key === "rotation") ? { CanRotate: false } : {}),
		});
	}
	return marks;
}
