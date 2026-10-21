// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Installer, type ContainerBuilder } from "@cse/di";
import type { EngineContext } from "../../Engine/Core/EngineContext";
import { ISdfWorld } from "./Contracts";

/**
 * The Sdf module's bindings: installed after the engine's own, only in
 * a build with the module (its game logic part brings it).
 */
export class SdfInstaller extends Installer<EngineContext> {
	public InstallBindings(
		builder: ContainerBuilder,
		engine: EngineContext,
	): void {
		builder.Bind( ISdfWorld ).FromFactory( () => engine.Sdf )
			.AsTransient();
	}
}
