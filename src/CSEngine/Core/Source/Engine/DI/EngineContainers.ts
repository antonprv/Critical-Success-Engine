// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	CSContainerBuilder, type CSContainer, type CSInstaller,
} from "@cse/di";
import type { IEngineContext } from "../Core/EngineContext";
import { CSEngineInstaller } from "./EngineInstaller";

/**
 * The game's containers: the root (the engine's subsystems and the game's
 * installers, for the whole run) and the current scene's child (the scene's
 * own installer, for as long as the scene). Components are injected from the
 * current one.
 */
export class CSEngineContainers {
	public readonly Root: CSContainer;

	private _scene: CSContainer | null = null;

	public constructor(
		private readonly _engine: IEngineContext,
		installers: readonly CSInstaller<IEngineContext>[],
		modules: readonly CSInstaller<IEngineContext>[] = [],
	) {
		const builder = new CSContainerBuilder();
		builder.Install( new CSEngineInstaller(), _engine );
		// the engine modules' (the build's: their parts bring them), then the
		// game's
		for ( const installer of [ ...modules, ...installers ] ) {
			builder.Install( installer, _engine );
		}
		this.Root = builder.Build();
	}

	/** The scene's container, or the root when the scene has no installer. */
	public get Current(): CSContainer {
		return this._scene ?? this.Root;
	}

	/**
	 * A new scene: the last one's container goes, this one's (if any) comes.
	 */
	public BeginScene( installer: CSInstaller<IEngineContext> | undefined ): void {
		this._scene?.Dispose();
		this._scene = installer
			? this.Root.CreateChild(
				( builder ) => builder.Install( installer, this._engine ),
			)
			: null;
	}
}

/** Legacy constructor name. Same function as {@link CSEngineContainers}. */
export { CSEngineContainers as EngineContainers };
