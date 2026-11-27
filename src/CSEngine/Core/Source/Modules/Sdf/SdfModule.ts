// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type EngineModule from "../../Engine/EngineModule";
import { CSdfBody } from "../../Engine/Components/Sdf/SdfBody";
import { CSdfWorm } from "../../Engine/Components/Sdf/SdfWorm";
import { ModuleInterface, CSModuleManager } from "../../Engine/Modules/ModuleManager";

/**
 * The Sdf module of the engine: the SDF world - its edits, meshes and ray-
 * marched rendering (@cse/sdf, in its own worker); the physics feels its
 * chunks. A project without it has none of its code, workers or files: its
 * parts are loaded only behind the build's Sdf flag (ModuleRules.ts). This
 * class marks it loaded in every thread.
 */
export default class SdfModule extends ModuleInterface {
	public override StartupModule(): void {
		const { Scenes } = CSModuleManager.Get()
			.GetModuleChecked<EngineModule>( "Engine" );

		for ( const [name, component] of Object.entries( {
			SdfBody: CSdfBody, SdfWorm: CSdfWorm,
		} ) ) {
			Scenes.RegisterMapComponent( name, component );
		}
	}

	public override SupportsDynamicReloading(): boolean {
		return false;
	}
}
