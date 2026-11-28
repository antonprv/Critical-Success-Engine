// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type EngineModule from "../../Engine/EngineModule";
import { CKinematicBody, CRigidBody, CStaticBody } from "../../Engine/Components/Physics/PhysicsBodies";
import { CMoverComponent } from "../../Engine/Components/Mover/MoverComponent";
import {
	CJumpOnSpace, CPlatformMover, CShooter, CTriggerZone,
} from "../../Engine/Gameplay/Scripts";
import { Module, CSModuleManager } from "../../Engine/Modules/ModuleManager";

/**
 * The Physics module of the engine: rigid bodies, colliders and character
 * movement (CSPhysics, our Bepu fork, as WASM in its own worker). A project
 * without it has none of its code, workers or files: its parts are loaded only
 * behind the build's Physics flag (ModuleRules.ts). This class marks it loaded
 * in every thread.
 */
export default class PhysicsModule extends Module {
	public override StartupModule(): void {
		const { Scenes } = CSModuleManager.Get()
			.GetModuleChecked<EngineModule>( "Engine" );

		for ( const [name, component] of Object.entries( {
			JumpOnSpace: CJumpOnSpace,
			KinematicBody: CKinematicBody,
			MoverComponent: CMoverComponent,
			PlatformMover: CPlatformMover,
			RigidBody: CRigidBody,
			Shooter: CShooter,
			StaticBody: CStaticBody,
			TriggerZone: CTriggerZone,
		} ) ) {
			Scenes.RegisterMapComponent( name, component );
		}
	}

	public override SupportsDynamicReloading(): boolean {
		return false;
	}
}

export { PhysicsModule };

/** @deprecated Use PhysicsModule. */
export { PhysicsModule as CSPhysicsModule };
