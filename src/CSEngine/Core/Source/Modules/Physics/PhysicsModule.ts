// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type EngineModule from "../../Engine/EngineModule";
import { KinematicBody, RigidBody, StaticBody } from "../../Engine/Components/Physics/PhysicsBodies";
import { MoverComponent } from "../../Engine/Components/Mover/MoverComponent";
import {
	JumpOnSpace, PlatformMover, Shooter, TriggerZone,
} from "../../Engine/Gameplay/Scripts";
import { ModuleInterface, ModuleManager } from "../../Engine/Modules/ModuleManager";

/**
 * The Physics module of the engine: rigid bodies, colliders and character
 * movement (CSPhysics, our Bepu fork, as WASM in its own worker). A project
 * without it has none of its code, workers or files: its parts are loaded only
 * behind the build's Physics flag (ModuleRules.ts). This class marks it loaded
 * in every thread.
 */
export default class PhysicsModule extends ModuleInterface {
	public override StartupModule(): void {
		const { Scenes } = ModuleManager.Get()
			.GetModuleChecked<EngineModule>( "Engine" );

		for ( const [name, component] of Object.entries( {
			JumpOnSpace, KinematicBody, MoverComponent, PlatformMover,
			RigidBody, Shooter, StaticBody, TriggerZone,
		} ) ) {
			Scenes.RegisterMapComponent( name, component );
		}
	}

	public override SupportsDynamicReloading(): boolean {
		return false;
	}
}
