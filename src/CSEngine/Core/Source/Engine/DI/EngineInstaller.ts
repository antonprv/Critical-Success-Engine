// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSInstaller, type CSContainerBuilder } from "@cse/di";
import type { IEngineContext } from "../Core/EngineContext";
import {
	IDataAssets, IDataStream, IInputSubsystem, IMapLoader, IRenderSubsystem,
	IScenes,
	ISettingsSubsystem, IStorage, ITime, IUiSubsystem, IWorld,
} from "./Contracts";

/**
 * Binds the core's subsystems to their contracts: each resolves to what the
 * engine has at that moment. The runtime installs it first, then the engine
 * modules' installers (Source/Modules/<Module>/Installer.ts: only the ones the
 * build has), then the game's.
 */
export class CSEngineInstaller extends CSInstaller<IEngineContext> {
	public InstallBindings(
		builder: CSContainerBuilder,
		engine: IEngineContext,
	): void {
		builder.Bind( IInputSubsystem ).FromFactory( () => engine.Input )
			.AsTransient();
		builder.Bind( IRenderSubsystem ).FromFactory( () => engine.Render )
			.AsTransient();
		builder.Bind( IUiSubsystem ).FromFactory( () => engine.Ui )
			.AsTransient();
		builder.Bind( ISettingsSubsystem ).FromFactory( () => engine.Settings )
			.AsTransient();
		builder.Bind( IStorage ).FromFactory( () => engine.Storage )
			.AsTransient();
		builder.Bind( IDataAssets ).FromFactory( () => engine.Data )
			.AsTransient();
		builder.Bind( IScenes ).FromFactory( () => engine.Scenes )
			.AsTransient();
		builder.Bind( IMapLoader ).FromFactory( () => engine.Scenes.MapLoader )
			.AsTransient();
		builder.Bind( IWorld ).FromFactory( () => engine.World )
			.AsTransient();
		builder.Bind( ITime ).FromFactory( () => engine.Time )
			.AsTransient();
		builder.Bind( IDataStream ).FromFactory( () => engine.Stream )
			.AsTransient();
	}
}

/** Legacy constructor name. Same function as {@link CSEngineInstaller}. */
export { CSEngineInstaller as EngineInstaller };
