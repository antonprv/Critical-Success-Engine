// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSInstaller, type CSContainerBuilder } from "@cse/di";
import type { IEngineContext } from "../../Engine/Core/EngineContext";
import { IPhysicsSubsystem } from "./Contracts";

/**
 * The Physics module's bindings: installed after the engine's own, only in
 * a build with the module (its game logic part brings it).
 */
export class CSPhysicsInstaller extends CSInstaller<IEngineContext> {
	public InstallBindings(
		builder: CSContainerBuilder,
		engine: IEngineContext,
	): void {
		builder.Bind( IPhysicsSubsystem ).FromFactory( () => engine.Physics )
			.AsTransient();
	}
}

/** @deprecated Use CSPhysicsInstaller. */
export { CSPhysicsInstaller as PhysicsInstaller };
