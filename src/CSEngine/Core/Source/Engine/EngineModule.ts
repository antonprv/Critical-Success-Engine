// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	DataAssetUrls,
	DefaultInputManifest,
	InputManifests,
	LoadUiDocument,
	Project,
	UiManifest,
	UiComponents,
} from "virtual:cse/project";
import type { CSInstaller } from "@cse/di";
import { CSChannelHub } from "./Core/Channels";
import type { IEngineContext } from "./Core/EngineContext";
import type { FProjectInput } from "./Input/InputActions";
import { GetPageUi, type IPageUi } from "./Core/PageUi";
import { Module } from "./Modules/ModuleManager";
import { CCameraComponent, CFixedCamera } from "./Components/Camera/CameraComponent";
import { CStrategyCamera } from "./Components/Camera/StrategyCamera";
import { CFollower } from "./Components/Follower";
import { CLight } from "./Components/Light";
import { CMaterial } from "./Components/Material";
import { CMeshRenderer } from "./Components/MeshRenderer";
import { CHudText, CSpinner } from "./Gameplay/PresentationScripts";
import { CSSceneRegistry } from "./Scenes/SceneRegistry";

/**
 * The engine's own module: the services game modules reach through
 * ModuleManager.Get().GetModuleChecked("Engine").
 */
export default class EngineModule extends Module {
	/**
	 * The scenes the game offers (the pause menu lists them; the first loads at
	 * startup).
	 */
	public readonly Scenes = new CSSceneRegistry( true );

	/**
	 * Plugin messages between this thread and the other side (the game logic
	 * worker and the page).
	 */
	public readonly Channels = new CSChannelHub();

	/**
	 * The game's DI installers (its CSGameInstaller, from the primary module's
	 * StartupModule): installed into the root container, after the engine's.
	 */
	public readonly Installers: CSInstaller<IEngineContext>[] = [];

	/**
	 * The project's UI documents: its manifest and how to read a document (the
	 * UI plugin shows them).
	 */
	public readonly ProjectUi = {
		Manifest: UiManifest,
		Components: UiComponents,
		Load: LoadUiDocument,
		/** The theme the game draws its documents in (none: the engine's). */
		Theme: Project.Ui.Theme,
	};

	/**
	 * The project's input manifests (its actions and bindings) and the one in
	 * use at start.
	 */
	public readonly ProjectInput: FProjectInput = {
		Manifests: InputManifests,
		Default: DefaultInputManifest,
	};

	/**
	 * The project's data assets (.csedata): where each sits, by Id, relative to
	 * the game's folder.
	 */
	public readonly ProjectData: Record<string, string> = DataAssetUrls;

	/**
	 * On the page: its menu and loading screen, for the plugin that draws them
	 * (null in the workers).
	 */
	public get PageUi(): IPageUi | null {
		return GetPageUi();
	}

	public override StartupModule(): void {
		for ( const [name, component] of Object.entries( {
			CameraComponent: {
				Type: CCameraComponent, Icon: "camera_alt", Subsystem: "render",
			},
			CMaterial: {
				Type: CMaterial, Icon: "palette", Subsystem: "render",
			},
			FixedCamera: {
				Type: CFixedCamera, Icon: "videocam", Subsystem: "render",
			},
			Follower: {
				Type: CFollower, Icon: "route", Subsystem: "gameplay",
			},
			HudText: {
				Type: CHudText, Icon: "text_fields", Subsystem: "ui",
			},
			Light: {
				Type: CLight, Icon: "lightbulb", Subsystem: "lighting",
			},
			MeshRenderer: {
				Type: CMeshRenderer, Icon: "view_in_ar", Subsystem: "render",
			},
			Spinner: {
				Type: CSpinner, Icon: "autorenew", Subsystem: "animation",
			},
			StrategyCamera: {
				Type: CStrategyCamera, Icon: "camera_alt", Subsystem: "render",
			},
		} as const ) ) {
			this.Scenes.RegisterMapComponent( name, component.Type, {
				Icon: component.Icon,
				Subsystem: component.Subsystem,
			} );
		}
	}

	/** The engine never unloads while the program runs. */
	public override SupportsDynamicReloading(): boolean {
		return false;
	}
}

export { EngineModule };

/** @deprecated Use EngineModule. */
export { EngineModule as CSEngineModule };
