// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { DefaultComponentDisplayName } from "../../../../CSEngine/Core/Source/Engine/Core/ComponentNames";
import type { FTextComponent, FTextEntity } from "./SceneText";
import { RenderOwnershipOf, type TRenderComponentSources } from "./Components";

export function IsCollisionBody(component: FTextComponent, sources?: TRenderComponentSources): boolean {
	if (component.Kind !== "comp") return false;
	const source = sources?.get(component.Type);
	if (source === null || source?.Language === "csharp") return false;
	if (source?.bCompilerComponent) {
		return source.Selectable !== false && !source.UnavailableModule && source.bAuthoredCollisionBody === true;
	}
	const name = DefaultComponentDisplayName(component.Type);
	return name === "Static Body" || name === "Kinematic Body";
}

export function CollisionRenderers(entity: FTextEntity, sources?: TRenderComponentSources): FTextComponent[] {
	return entity.Components.filter(component => RenderOwnershipOf(component, sources) === "Mesh Renderer");
}

/** Do not delete or silently retarget the renderer used by an authored convex body. */
export function CollisionRemovalConflict(entity: FTextEntity, component: FTextComponent, sources?: TRenderComponentSources): string | undefined {
	if (!entity.bMapEntity) return undefined;
	const before = CollisionRenderers(entity, sources);
	if (!before.includes(component)) return undefined;
	const after = before.filter(renderer => renderer !== component);
	for (const body of entity.Components) {
		if (!IsCollisionBody(body, sources) || body.Props.CollisionMode !== "Convex") continue;
		const index = body.Props.CollisionRenderer;
		const previous = before[typeof index === "number" ? index : before.length - 1];
		const next = after[typeof index === "number" ? index : after.length - 1];
		if (previous !== next) return body.Type + " requires its collision renderer. Change the collision settings or remove the body first.";
	}
	return undefined;
}
