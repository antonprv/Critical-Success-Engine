// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { DefaultComponentDisplayName } from "../../../../CSEngine/Core/Source/Engine/Core/ComponentNames";
import type { TextComponent, TextEntity } from "./SceneText";

export function IsCollisionBody(component: TextComponent): boolean {
	const name = DefaultComponentDisplayName(component.Type);
	return component.Kind === "comp" && (name === "Static Body" || name === "Kinematic Body");
}

export function CollisionRenderers(entity: TextEntity): TextComponent[] {
	return entity.Components.filter((component) =>
		component.Kind === "comp" && DefaultComponentDisplayName(component.Type) === "Mesh Renderer");
}
