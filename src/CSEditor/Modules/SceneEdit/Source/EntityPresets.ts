import { MapMeshPresets, type EMapMeshPreset } from "../../../../CSEngine/Core/Source/Engine/Components/MapMeshSelection";
import type { FTextComponent } from "./SceneText";

export const PhysicsPresetBodies = ["Static", "Kinematic"] as const;
export type EEntityPreset = "empty" | "group" | "character" | "camera" | `${typeof PhysicsPresetBodies[number]} ${EMapMeshPreset}`;

export function EntityPreset(preset: EEntityPreset): { Name: string; Components: FTextComponent[] } {
	const component = (Type: string, Props: FTextComponent["Props"] = {}): FTextComponent => ({ Kind: "comp", Type, Props });
	if (preset === "camera") return { Name: "Camera", Components: [component("CameraComponent", { TargetName: "Character" })] };
	if (preset === "empty") return { Name: "Entity", Components: [] };
	if (preset === "group") return { Name: "Group", Components: [] };
	const [body, shape] = preset.split(" ");
	if (preset === "character") return { Name: "Character", Components: [
		component("MeshRenderer", { Preset: "Capsule" }), component("CMaterial"), component("MoverComponent", { CameraName: "Camera" }),
	] };
	if (!shape || !PhysicsPresetBodies.some((kind) => kind === body) || !MapMeshPresets.some((kind) => kind === shape)) {
		return { Name: "Entity", Components: [] };
	}
	return { Name: preset, Components: [
		component("MeshRenderer", { Preset: shape }), component("CMaterial"),
		component(`${body}Body`, { CollisionMode: "Simple", CollisionShape: shape }),
	] };
}
