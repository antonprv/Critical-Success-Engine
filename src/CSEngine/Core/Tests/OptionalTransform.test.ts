// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { Component } from "../Source/Engine/Core/Component";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { MeshRenderer } from "../Source/Engine/Components/MeshRenderer";
import { MakeWorld } from "./helpers";
import {
	CompileMapDocument, ReadCompiledMapDocument,
} from "../Source/Engine/Scenes/CompiledMapDocument";
import { ReadMapDocument } from "../Source/Engine/Scenes/MapDocument";
import { SceneRegistry } from "../Source/Engine/Scenes/SceneRegistry";
import { ToRuntimeScene } from "../Source/Engine/Scenes/SceneCoordinates";

class CGroupLogic extends Component {
	public static readonly bRequiresTransform = false;

	public Count = 0;

	public override Update(): void {
		this.Count++;
	}
}

it( "spawns a group without allocating or synthesizing a pose", () => {
	const { world } = MakeWorld();
	const group = world.Spawn( Ent( "Group", [Comp( CGroupLogic )], {
		hasTransform: false, localEntityId: "group",
	} ) );
	expect( world.Poses.Used ).toBe( 0 );
	expect( group.HasTransform ).toBe( false );
	expect( () => group.Transform ).toThrow( "no Transform" );
	expect( () => group.LegacyTransform ).toThrow( "no Transform" );
	expect( () => group.Scale ).toThrow( "no Transform" );
	expect( () => {
		group.Scale = [1, 1, 1];
	} ).toThrow( "no Transform" );
	world.FlushLifecycle();
	world.RunUpdate( 0.1 );
	expect( group.RequireComponent( CGroupLogic ).Count ).toBe( 1 );
	expect( () => group.AddComponent( new MeshRenderer() ) )
		.toThrow( "requires Transform" );
	expect( group.Components ).toHaveLength( 1 );
	expect( () => world.AddRenderable( group ) ).toThrow( "no Transform" );
	expect( world.RenderCount ).toBe( 0 );
	expect( world.Renderables.size ).toBe( 0 );
	group.Destroy();
	world.FlushDestroyed();
	expect( world.Count ).toBe( 0 );
	const old = world.Spawn( Ent( "Legacy", [] ) );
	expect( old.HasTransform ).toBe( true );
	expect( old.Transform.Slot ).toBe( 0 );
	expect( old.Scale ).toEqual( [1, 1, 1] );
	old.Destroy();
	world.FlushDestroyed();
	const explicit = world.Spawn( Ent( "Explicit", [], {
		hasTransform: true, scale: [2, 3, 4],
	} ) );
	expect( explicit.Transform.Slot ).toBe( 0 );
	expect( explicit.Scale ).toEqual( [2, 3, 4] );
} );

it( "rejects missing spatial dependencies before mutating the world", () => {
	const { world } = MakeWorld();
	expect( () => world.Spawn( Ent( "Invalid", [Comp( MeshRenderer )], {
		hasTransform: false,
	} ) ) ).toThrow( "requires Transform" );
	for ( const pose of [
		{ position: [0, 0, 0] as [number, number, number] },
		{ rotation: [0, 0, 0, 1] as [number, number, number, number] },
		{ scale: [1, 1, 1] as [number, number, number] },
	] ) {
		expect( () => world.Spawn( Ent( "Invalid", [], {
			hasTransform: false, ...pose,
		} ) ) ).toThrow( "without Transform" );
	}
	expect( world.Count ).toBe( 0 );
	expect( world.Poses.Used ).toBe( 0 );
} );

it( "preserves explicit absence through JSON, compilation and spawning", () => {
	const map = {
		version: 1, id: "group", name: "Group", description: "",
		entities: [
			{ localEntityId: "group", name: "Group", hasTransform: false,
				components: [] },
			{ localEntityId: "legacy", name: "Legacy", components: [] },
			{ localEntityId: "actor", name: "Actor", hasTransform: true,
				components: [] },
		],
	};
	const text = JSON.stringify( map );
	expect( ReadMapDocument( text ) ).toEqual( map );
	const compiled = ReadCompiledMapDocument( CompileMapDocument( text ) );
	expect( compiled ).toEqual( map );
	const { world } = MakeWorld();
	const scene = ToRuntimeScene( new SceneRegistry()
		.ResolveMapManifest( compiled ) );
	const entities = scene.entities.map( entity => world.Spawn( entity ) );
	expect( entities.map( entity => entity.HasTransform ) )
		.toEqual( [false, true, true] );
	expect( world.Poses.Used ).toBe( 2 );
	for ( const invalid of [
		{ hasTransform: "false" },
		{ hasTransform: false, position: [0, 0, 0] },
		{ hasTransform: false, rotation: [0, 0, 0, 1] },
		{ hasTransform: false, scale: [1, 1, 1] },
	] ) {
		expect( () => ReadMapDocument( JSON.stringify( {
			...map, entities: [{ ...map.entities[0], ...invalid }],
		} ) ) ).toThrow( "record" );
	}
} );
