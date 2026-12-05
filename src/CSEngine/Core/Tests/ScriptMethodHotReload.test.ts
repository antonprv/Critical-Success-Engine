// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it, vi } from "vitest";
import { Component } from "../Source/Engine/Core/Component";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import {
	ApplyPlayMethodBody, type FMethodBodyResult,
} from "../Source/Engine/Runtime/ScriptMethodHotReload";
import { SceneRegistry } from "../Source/Engine/Scenes/SceneRegistry";
import { EGameLogicMsg } from "../Source/Workers/Common/CommonEnums";
import { Harness } from "./Harness";

class Counter extends Component {
	public Value = 1;

	public Read(): number {
		return this.Value;
	}
}

const Scene = ( id: string, entities: ReturnType<typeof Ent>[] ) => ( {
	id, name: id, description: "", entities,
} );

it( "replaces a live method body and keeps the entity", async () => {
	const registry = new SceneRegistry().Register( Scene( "play", [
		Ent( "Player", [Comp( Counter )], { localEntityId: "player" } ),
		Ent( "Spare", [Comp( Counter )], { localEntityId: "spare" } ),
	] ) );
	const harness = new Harness( registry );

	await harness.BootToScene();
	const { Scenes, World } = harness.runtime.Context;
	const player = World.FindByName( "Player" )!;
	const spare = World.FindByName( "Spare" )!;
	const counter = player.GetComponent( Counter )!;
	const other = spare.GetComponent( Counter )!;

	counter.Value = 7;
	other.Value = 2;
	const playerId = player.Id;
	const reply = { postMessage: vi.fn(), close: vi.fn() };

	expect( Scenes.ApplyMethodBody(
		"Counter", "Read", "return this.Value + 3;",
	) ).toBe( "applied" );
	expect( counter.Read() ).toBe( 10 );
	expect( other.Read() ).toBe( 5 );
	expect( counter.Value ).toBe( 7 );
	expect( player.Id ).toBe( playerId );
	expect( player.IsDestroyed ).toBe( false );
	expect( Scenes.CurrentSceneId ).toBe( "play" );
	expect( Scenes.IsLoading ).toBe( false );
	expect( Scenes.ApplyMethodBody( "Counter", "Write", "return 1;" ) )
		.toBe( "deferred" );
	expect( "Write" in counter ).toBe( false );
	expect( counter.Read() ).toBe( 10 );
	expect( Scenes.ApplyMethodBody( "Counter", "Read", "return (" ) )
		.toBe( "deferred" );
	expect( counter.Read() ).toBe( 10 );

	harness.runtime.HandleMainMessage( {
		type: EGameLogicMsg.ApplyMethodBody,
		reply: reply as never,
		componentName: "Counter",
		methodName: "Read",
		body: "return this.Value + 1;",
	} );
	expect( reply.postMessage ).toHaveBeenCalledExactlyOnceWith( "applied" );
	expect( reply.close ).toHaveBeenCalledOnce();
	expect( counter.Read() ).toBe( 8 );
	expect( player.Id ).toBe( playerId );
} );

it( "defers before a scene is playing", () => {
	const harness = new Harness( new SceneRegistry() );

	expect( harness.runtime.Context.Scenes.CurrentSceneId ).toBeNull();
	expect( harness.runtime.Context.Scenes.ApplyMethodBody(
		"Counter", "Read", "return 1;",
	) ).toBe( "deferred" );
} );

class OwnRead extends Component {
	public Value = 4;

	public Read(): number {
		return this.Value;
	}
}

class DataRead extends Component {
	public Read = 1;
}

class Plain extends Component {
	public Value = 1;
}

class LockedRead extends Component {
	public Read(): number {
		return 1;
	}
}

Object.defineProperty( LockedRead.prototype, "Read", {
	value(): number {
		return 1;
	},
	writable: false,
	configurable: false,
} );

class SealedRead extends Component {
	public Read(): number {
		return 1;
	}
}

Object.defineProperty( SealedRead.prototype, "Read", {
	value(): number {
		return 1;
	},
	writable: false,
	configurable: true,
} );

const Live = (
	components: readonly object[], destroyed = false,
): { IsDestroyed: boolean; Components: readonly object[]; } => ( {
	IsDestroyed: destroyed, Components: components,
} );

it( "keeps the last body when the edit cannot be installed", () => {
	const own = new OwnRead();
	const other = new OwnRead();

	own.Read = function Read( this: OwnRead ): number {
		return this.Value;
	};
	const entities = [
		Live( [], false ),
		Live( [own], true ),
		Live( [new DataRead()], false ),
		Live( [other], false ),
	];
	const body = "return this.Value + 3;";
	const defer = (
		loading: boolean,
		sceneId: string | null,
		name: string,
		method: string,
		source: string,
		rows = entities,
	): FMethodBodyResult => ApplyPlayMethodBody(
		loading, sceneId, rows, name, method, source,
	);

	expect( defer( true, "play", "OwnRead", "Read", body ) )
		.toBe( "deferred" );
	expect( defer( false, null, "OwnRead", "Read", body ) )
		.toBe( "deferred" );
	expect( defer( false, "play", "Own Read", "Read", body ) )
		.toBe( "deferred" );
	expect( defer( false, "play", "OwnRead", "Read now", body ) )
		.toBe( "deferred" );
	expect( defer( false, "play", "OwnRead", "Read", "" ) )
		.toBe( "deferred" );
	expect( defer(
		false, "play", "OwnRead", "Read", "return 1;".padEnd( 16385, " " ),
	) ).toBe( "deferred" );
	expect( defer( false, "play", "OwnRead", "Read", "return (" ) )
		.toBe( "deferred" );
	expect( defer( false, "play", "Missing", "Read", body ) )
		.toBe( "deferred" );
	expect( defer(
		false, "play", "DataRead", "Read", body, [Live( [new DataRead()] )],
	) ).toBe( "deferred" );
	expect( defer(
		false, "play", "Plain", "Read", body, [Live( [new Plain()] )],
	) ).toBe( "deferred" );
	expect( defer(
		false, "play", "LockedRead", "Read", body, [Live( [new LockedRead()] )],
	) ).toBe( "deferred" );
	expect( new LockedRead().Read() ).toBe( 1 );
	const blocked = new OwnRead();

	Object.defineProperty( blocked, "Read", {
		value: 1, writable: true, configurable: true,
	} );
	expect( defer(
		false, "play", "OwnRead", "Read", body, [Live( [other, blocked] )],
	) ).toBe( "deferred" );
	expect( own.Read() ).toBe( 4 );
	expect( other.Read() ).toBe( 4 );

	const bare = Object.create( null ) as { constructor: { name: string; }; };

	bare.constructor = function Bare() {
		/* no prototype chain */
	};
	expect( ApplyPlayMethodBody(
		false, "play", [Live( [bare] )], "Bare", "Read", body,
	) ).toBe( "deferred" );
	expect( own.Read() ).toBe( 4 );
} );

it( "replaces an own method and a sealed prototype method", () => {
	const own = new OwnRead();
	const sibling = new OwnRead();
	const sealed = new SealedRead();

	own.Value = 4;
	sibling.Value = 2;
	own.Read = function Read( this: OwnRead ): number {
		return this.Value;
	};
	expect( ApplyPlayMethodBody(
		false,
		"play",
		[Live( [] ), Live( [own, sibling, sealed] )],
		"OwnRead",
		"Read",
		"return this.Value + 3;",
	) ).toBe( "applied" );
	expect( own.Read() ).toBe( 7 );
	expect( sibling.Read() ).toBe( 5 );
	expect( ApplyPlayMethodBody(
		false,
		"play",
		[Live( [sealed] )],
		"SealedRead",
		"Read",
		"return 9;",
	) ).toBe( "applied" );
	expect( sealed.Read() ).toBe( 9 );
	const written = Object.getOwnPropertyDescriptor(
		SealedRead.prototype, "Read",
	);

	expect( written?.writable ).toBe( false );
} );
