import { expect, it } from "vitest";
import { Module } from "../Source/Engine/Modules/ModuleManager";
import AIExecutionModule, {
	CSAIExecutionModule,
} from "../../Modules/Engine/AIExecution/Source/AIExecutionModule";
import AIFactsModule, {
	CSAIFactsModule,
} from "../../Modules/Engine/AIFacts/Source/AIFactsModule";
import CompiledMapsModule, {
	CSCompiledMapsModule,
} from "../../Modules/Engine/CompiledMaps/Source/CompiledMapsModule";
import MapPhysicsModule, {
	CSMapPhysicsModule,
} from "../../Modules/Engine/MapPhysics/Source/MapPhysicsModule";
import NavAirModule, {
	CSNavAirModule,
} from "../../Modules/Engine/NavAir/Source/NavAirModule";
import NavigationModule, {
	CSNavigationModule,
} from "../../Modules/Engine/Navigation/Source/NavigationModule";

it.each( [
	["AIExecutionModule", AIExecutionModule, CSAIExecutionModule],
	["AIFactsModule", AIFactsModule, CSAIFactsModule],
	["CompiledMapsModule", CompiledMapsModule, CSCompiledMapsModule],
	["MapPhysicsModule", MapPhysicsModule, CSMapPhysicsModule],
	["NavAirModule", NavAirModule, CSNavAirModule],
	["NavigationModule", NavigationModule, CSNavigationModule],
] )(
	"uses readable module name %s",
	( expected, ModuleClass, LegacyModule ) => {
		expect( ModuleClass.name ).toBe( expected );
		expect( LegacyModule ).toBe( ModuleClass );
		expect( new ModuleClass() ).toBeInstanceOf( Module );
	},
);
