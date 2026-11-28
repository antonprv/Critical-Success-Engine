import { expect, it } from "vitest";
import { Module } from "../Source/Engine/Modules/ModuleManager";
import AudioModule, { CSAudioModule } from "../Source/Modules/Audio/AudioModule";
import PhysicsModule, { CSPhysicsModule } from "../Source/Modules/Physics/PhysicsModule";
import CSharpScriptingModule, { CSCSharpScriptingModule }
	from "../Source/Modules/CSharpScripting/CSharpScriptingModule";

it.each( [
	[ "AudioModule", AudioModule, CSAudioModule ],
	[ "PhysicsModule", PhysicsModule, CSPhysicsModule ],
	[ "CSharpScriptingModule", CSharpScriptingModule, CSCSharpScriptingModule ],
] )( "uses the readable module name %s", ( expectedName, ModuleClass, LegacyModule ) => {
	expect( ModuleClass.name ).toBe( expectedName );
	expect( LegacyModule ).toBe( ModuleClass );
	expect( new ModuleClass() ).toBeInstanceOf( Module );
	expect( new ModuleClass().SupportsDynamicReloading() ).toBe( false );
} );
