// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it, vi } from "vitest";
import { CComponent, ShowAs } from "../Source/Engine/Core/Component";
import {
	CSModuleManager,
	Module,
	EModuleType,
	EModuleLoadingPhase,
} from "../Source/Engine/Modules/ModuleManager";
import { CSSceneRegistry } from "../Source/Engine/Scenes/SceneRegistry";
import {
	RegisterScriptComponents,
} from "../Source/Engine/Scenes/ScriptComponentRegistration";

async function Fixture() {
	const modules = new CSModuleManager();
	modules.Register( {
		Name: "Game", Type: EModuleType.Runtime,
		LoadingPhase: EModuleLoadingPhase.Default,
		Load: async () => ( { default: Module } ),
	} );
	await modules.LoadModuleChecked( "Game" );
	return { modules, scenes: new CSSceneRegistry() };
}

it(
	"registers the source key and retains legacy keys and actual constructor "
		+ "identity",
	async()=>{
		const {modules,scenes}=await Fixture();
		class CNew extends CComponent {
		}
		scenes.RegisterMapComponent( "Legacy",CNew );
		const skipped = vi.fn( async()=>CNew );
		await RegisterScriptComponents( scenes,modules,[
			{Name:"CNew",Module:"Game",Load:async()=>CNew},
			{Name:"Unloaded",Module:"Unloaded",Load:skipped},
		] );
		expect( skipped ).not.toHaveBeenCalled();
		const map = scenes.ResolveMapManifest( {
			version:1,id:"scene",name:"Scene",description:"",
			entities:[
				{
					name:"test",
					localEntityId:"test",
					components:["CNew","New","Legacy"].map(
						type=>( {type,props:{}} ),
					),
				},
			],
		} );
		expect( map.entities[0]!.components.map( c=>c.type ) )
			.toEqual( [CNew,CNew,CNew] );
	},
);

it.each( [null, class Unrelated {
}] )( "rejects an export which is not an actual CComponent: %s",async value=>{
	const {modules,scenes}=await Fixture();
	await expect( RegisterScriptComponents( scenes,modules,[
		{Name:"Wrong",Module:"Game",Load:async()=>value},
	] ) ).rejects.toThrow( "Invalid generated component Wrong in Game" );
} );

it(
	"does not replace an existing registration with an unrelated constructor",
	async()=>{
		const {modules,scenes}=await Fixture();
		class CExisting extends CComponent {
		}
		class CNew extends CComponent {
		}
		scenes.RegisterMapComponent( "CNew",CExisting );
		await expect( RegisterScriptComponents( scenes,modules,[
			{Name:"CNew",Module:"Game",Load:async()=>CNew},
		] ) ).rejects
			.toThrow( "Map component \"CNew\" is already registered." );
	},
);


it( "preserves the original display key after ShowAs", async () => {
	const { modules, scenes } = await Fixture();
	@ShowAs( "Renamed Foo" )
	class CFoo extends CComponent {
	}
	await RegisterScriptComponents( scenes, modules, [
		{Name:"CFoo",Module:"Game",Load:async()=>CFoo},
	] );
	const map = scenes.ResolveMapManifest( {
		version:1,id:"scene",name:"Scene",description:"",
		entities:[{
			name:"test",localEntityId:"test",
			components:["CFoo","Foo","Renamed Foo"].map(
				type=>( {type,props:{}} ),
			),
		}],
	} );
	expect( map.entities[0]!.components.map( c=>c.type ) )
		.toEqual( [CFoo,CFoo,CFoo] );
} );

it( "resolves exact aliases without inventing display keys", async () => {
	const { modules, scenes } = await Fixture();
	class CNew extends CComponent {
	}
	const entry = {
		Name: "CNew", Module: "Game", ScriptAliases: ["CLegacy", "CNew"],
		Load: async () => CNew,
	};
	await RegisterScriptComponents( scenes, modules, [entry] );
	const map = ( type: string ) => scenes.ResolveMapManifest( {
		version: 1, id: "scene", name: "Scene", description: "",
		entities: [{
			name: "test", localEntityId: "test",
			components: [{ type, props: {} }],
		}],
	} );
	expect( map( "CLegacy" ).entities[0]!.components[0]!.type ).toBe( CNew );
	expect( () => map( "Legacy" ) )
		.toThrow( "Unknown map component \"Legacy\"" );
} );

it( "refuses an alias conflicting with an existing key", async () => {
	const { modules, scenes } = await Fixture();
	class COld extends CComponent {
	}
	class CNew extends CComponent {
	}
	scenes.RegisterMapComponent( "Legacy", COld );
	const entry = {
		Name: "CNew", Module: "Game", ScriptAliases: ["Legacy"],
		Load: async () => CNew,
	};
	await expect( RegisterScriptComponents( scenes, modules, [entry] ) )
		.rejects.toThrow( "Map component \"Legacy\" is already registered." );
} );
