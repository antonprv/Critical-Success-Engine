// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { BlenderToLegacyExtents, BlenderToLegacyPoints } from "../../../../CSEngine/Core/Source/Engine/Math/WorldBasis";
import { ResolveMapMesh } from "../../../../CSEngine/Core/Source/Engine/Components/MapMeshSelection";
import { RenderOwnershipOf, type TRenderComponentSources } from "./Components";
import { EPhysShape, ERendMesh } from "../../../../CSEngine/Core/Source/Workers/Common/CommonEnums";
import { CollisionRenderers, IsCollisionBody } from "./CollisionAuthoring";
import { ScaledViewportShape, type FViewportShape, type FViewportMark } from "./EditorViewport";
import type { FTextComponent, FTextEntity } from "./SceneText";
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

function BoundsOf(shape: FViewportShape): { Center: [number, number, number]; Size: [number, number, number]; } | undefined {
	if (shape.Kind === "Box") return { Center: [0, 0, 0], Size: shape.Size };
	if (shape.Kind === "Sphere") return { Center: [0, 0, 0], Size: [shape.Diameter, shape.Diameter, shape.Diameter] };
	if (shape.Kind === "Capsule") {
		const width = shape.Radius * 2;
		return { Center: [0, 0, 0], Size: [width, width, shape.Height] };
	}
	if (shape.Kind === "Cylinder") return { Center: [0, 0, 0], Size: [shape.Diameter, shape.Diameter, shape.Height] };
	return undefined;
}

function ComponentMesh(component: FTextComponent | undefined): Record<string, unknown> | undefined {
	if (!component) return undefined;
	const model = component.Props.Preset || component.Props.Model
		? ResolveMapMesh(component.Props.Preset, component.Props.Model)
		: component.Props.Mesh;
	return model && typeof model === "object" && !Array.isArray(model) ? model as Record<string, unknown> : undefined;
}

function PhysicsShape(value: unknown, basis: number): FViewportShape | undefined {
	if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
	const record = value as Record<string, unknown>;
	const size = verticesColor(record.size);
	if (record.shape === EPhysShape.Box && size) {
		return { Kind: "Box", Size: basis === 2 ? BlenderToLegacyExtents(size) : size };
	}
	if (record.shape === EPhysShape.Sphere && typeof record.radius === "number") {
		return { Kind: "Sphere", Diameter: record.radius * 2 };
	}
	if (record.shape === EPhysShape.Capsule && typeof record.radius === "number" && typeof record.height === "number") {
		return { Kind: "Capsule", Radius: record.radius, Height: record.height };
	}
	if (record.shape === EPhysShape.Cylinder && typeof record.radius === "number" && typeof record.height === "number") {
		return { Kind: "Cylinder", Diameter: record.radius * 2, Height: record.height };
	}
	return undefined;
}

function CollisionOverlay(entity: FTextEntity, basis: number, sources?: TRenderComponentSources): FViewportShape | undefined {
	const body = entity.Components.find(component => IsCollisionBody(component, sources));
	if (!body || body.Props.ShowCollision !== true) return undefined;
	if (body.Props.CollisionMode === "Convex") {
		const renderers = CollisionRenderers(entity, sources);
		const chosen = typeof body.Props.CollisionRenderer === "number" ? body.Props.CollisionRenderer : renderers.length - 1;
		return ReadMapPrimitive(ComponentMesh(renderers[chosen]), basis);
	}
	if (typeof body.Props.CollisionShape === "string" && body.Props.CollisionShape !== "") {
		const mesh = ResolveMapMesh(body.Props.CollisionShape, "");
		return mesh ? ReadMapPrimitive(mesh as unknown as Record<string, unknown>, basis) : undefined;
	}
	return PhysicsShape(body.Props.Shape, basis);
}

/** Top-view marks in viewport axes. Renderable map entities default to the runtime origin. */
export function BuildViewportMarks(entities: readonly FTextEntity[], sources?: TRenderComponentSources): FViewportMark[] {
	const marks: FViewportMark[] = [];
	for (const entity of entities) {
		if (entity.bHasTransform === false || (!entity.Position && !entity.bMapEntity)) continue;
		const world = SceneWorldPose(entities, entity);
		const renderer = entity.Components.find(component => RenderOwnershipOf(component, sources) === "Mesh Renderer");
		const material = entity.Components.find(component => RenderOwnershipOf(component, sources) === "Material");
		const mesh = ComponentMesh(renderer);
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
		const collision = entity.bMapEntity ? CollisionOverlay(entity, renderer?.PreviewBasis ?? 2, sources) : undefined;
		const scale = entity.bMapEntity ? entity.Scale ?? [1, 1, 1] as [number, number, number] : undefined;
		const shaped = primitive && scale ? ScaledViewportShape(primitive, scale) : primitive;
		const collisionScaled = collision && scale ? ScaledViewportShape(collision, scale) : collision;
		const pickBounds = !entity.Size && shaped && shaped.Kind !== "Triangles" ? BoundsOf(shaped) : undefined;
		const scaledVertices = vertices && scale ? vertices.map((value, index) => value * scale[index % 3]!) : vertices;
		const vertexBounds = scaledVertices && scaledVertices !== vertices ? (() => {
			const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
			scaledVertices.forEach((value, index) => { const axis = index % 3; min[axis] = Math.min(min[axis]!, value); max[axis] = Math.max(max[axis]!, value); });
			return { Center: min.map((value, axis) => (value + max[axis]!) / 2) as [number, number, number], Size: min.map((value, axis) => Math.max(0.01, max[axis]! - value)) as [number, number, number] };
		})() : bounds;
		if (entity.bMapEntity && !primitive && !vertices && !gltf && !collision) continue;
		marks.push({
			Name: entity.Name,
			...(entity.Parent ? { Parent: entity.Parent } : {}),
			X: world.Position.X,
			Y: world.Position.Y,
			Z: world.Position.Z,
			...(entity.Size ? { Size: entity.Size } : {}),
			...(scale ? { Scale: scale } : {}),
			...(shaped ? { Shape: shaped } : {}),
			...(scaledVertices ? { Triangles: scaledVertices } : {}),
			...(vertexBounds ? { ModelBounds: vertexBounds } : {}),
			...(entity.Color ? { Color: entity.Color } : (vertices || primitive) && componentColor ? { Color: componentColor } : {}),
			...(gltf ? { Model: gltf } : {}),
			...(pickBounds ? { ModelBounds: pickBounds } : {}),
			...(collisionScaled ? { Collision: collisionScaled } : {}),
			...(entity.Rotation || entity.Parent ? { Rotation: world.Rotation.ToTuple() } : {}),
			...(entity.Pending?.some((field) => field.Key === "rotation") ? { CanRotate: false } : {}),
		});
	}
	return marks;
}
