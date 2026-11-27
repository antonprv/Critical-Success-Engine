// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// Shared test harness: runs the real CSGameLogicRuntime against fake ports,
// playing the part of the render, physics, audio and UI workers (answering
// their sync markers, posting physics snapshots).

import { SentCommands } from "./SentCommands";
import type { DataAssets } from "../Source/Engine/Data/DataAsset";
import type { CSSettingsStorage } from "../Source/Engine/Storage/SettingsStorage";
import type { FProjectInput } from "../Source/Engine/Input/InputActions";
import { GamesSampleData, HarnessInput } from "./InputFixture";
// the scenes' games use the UI plugin (Coin Hunt's HUD)
import "./GameUiFixture";
import type { CSChannelHub } from "../Source/Engine/Core/Channels";
import type { Installer } from "@cse/di";
import type { IEngineContext } from "../Source/Engine/Core/EngineContext";
import {
	CSGameLogicRuntime, type FScriptsLoader,
} from "../Source/Engine/Runtime/GameLogicRuntime";
import { SceneRegistry } from "../Source/Engine/Scenes/SceneRegistry";
import {
	BouncingBallScene,
} from "../../../Templates/Blank/Source/Scenes/BouncingBallScene";
import {
	GameInstaller as BlankInstaller,
} from "../../../Templates/Blank/Source/GameInstaller";
import {
	GameInstaller as CoinHuntInstaller,
} from "../../../Templates/CoinHunt/Source/GameInstaller";
import {
	GameInstaller as FirstPersonInstaller,
} from "../../../Templates/FirstPerson/Source/GameInstaller";
import {
	GameInstaller as ThirdPersonInstaller,
} from "../../../Templates/ThirdPerson/Source/GameInstaller";
import {
	GameInstaller as TopDownInstaller,
} from "../../../Templates/TopDown/Source/GameInstaller";
import {
	CoinHuntScene,
} from "../../../Templates/CoinHunt/Source/Scenes/CoinHuntScene";
import {
	CharacterTestScene,
} from "../../../Templates/FirstPerson/Source/Scenes/CharacterTestScene";
import {
	ThirdPersonScene,
} from "../../../Templates/ThirdPerson/Source/Scenes/ThirdPersonScene";
import {
	TopDownScene,
} from "../../../Templates/TopDown/Source/Scenes/TopDownScene";
import {
	EPhysOpType,
	EPhysState,
	ERenderMsg,
	ERendOpType,
	EUiMsg,
} from "../Source/Workers/Common/CommonEnums";
import type {
	FPhysicsCommand,
} from "../Source/Workers/Protocol/PhysicsGameLogicProtocol";
import {
	BODY_STRIDE,
	CHARACTER_STRIDE,
} from "../Source/Workers/Protocol/TransformProtocol";

/**
 * A MessagePort stand-in: records what the runtime posts, lets the test push
 * messages in.
 */
export class FakePort {
	public readonly sent: unknown[] = [];

	public onmessage: ( ( event: { data: unknown; } ) => void ) | null = null;

	public postMessage( message: unknown ): void {
		this.sent.push( message );
	}

	public Receive( data: unknown ): void {
		this.onmessage?.( { data } );
	}
}

export const tick = (): Promise<void> => new Promise(
	( resolve ) => setTimeout( resolve, 0 ),
);

export class Harness {
	public readonly render = new FakePort();

	public readonly physics = new FakePort();

	public readonly audio = new FakePort();

	public readonly ui = new FakePort();

	public readonly sdf = new FakePort();

	public readonly runtime: CSGameLogicRuntime;

	private _physicsSeen = 0;

	private _renderSeen = 0;

	public constructor(
		registry: SceneRegistry,
		channels?: CSChannelHub,
		input: FProjectInput = HarnessInput(),
		storage?: CSSettingsStorage,
		data: DataAssets = GamesSampleData(),
		scripts: FScriptsLoader | null = null,
		installers: readonly Installer<IEngineContext>[] = TemplateInstallers(),
	) {
		this.runtime = new CSGameLogicRuntime(
			{
				render: this.render as never,
				physics: this.physics as never,
				audio: this.audio as never,
				ui: this.ui as never,
				sdf: this.sdf as never,
			},
			registry,
			channels,
			input,
			storage,
			data,
			scripts,
			installers,
		);
	}

	/**
	 * Plays the part of the render + physics workers: answers every Sync marker
	 * so scene loading can proceed.
	 */
	public async Pump(): Promise<void> {
		for ( let i = 0; i < 20; i++ ) {
			await tick();
			this.AckSyncs();
		}
	}

	/** Answers the Sync markers posted since the last call. */
	public AckSyncs(): void {
		for ( ; this._physicsSeen
			< this.physics.sent.length; this._physicsSeen++ ) {
			for ( const command of this.PhysicsBatchInternal( this._physicsSeen ) ) {
				if ( command.operation === EPhysOpType.Sync ) {
					this.physics.Receive(
						{ state: EPhysState.SyncAck, token: command.token },
					);
				}
			}
		}
		for ( ; this._renderSeen
			< this.render.sent.length; this._renderSeen++ ) {
			const message = this.render.sent[this._renderSeen] as {
				operation: ERendOpType;
				token?: number;
			};

			if ( message.operation === ERendOpType.Sync ) {
				this.render.Receive(
					{ type: ERenderMsg.SyncAck, token: message.token },
				);
			}
		}
	}

	private PhysicsBatchInternal( index: number ): FPhysicsCommand[] {
		return SentCommands( this.physics.sent[index] );
	}

	/**
	 * Forget everything recorded so far (also rewinds the pump's read cursors,
	 * which index into the recorded lists).
	 */
	public ClearSent(): void {
		this.physics.sent.length = 0;
		this.render.sent.length = 0;
		this._physicsSeen = 0;
		this._renderSeen = 0;
	}

	public AllPhysicsCommands(): FPhysicsCommand[] {
		return this.physics.sent.flatMap( ( _, i ) => this.PhysicsBatchInternal( i ) );
	}

	public UiMessages( type: EUiMsg ): {
		type: EUiMsg;
		[key: string]: unknown;
	}[] {
		return ( this.ui.sent as { type: EUiMsg; }[] ).filter(
			( m ) => m.type === type,
		);
	}

	public async BootToScene(): Promise<void> {
		void this.runtime.Boot();
		this.render.Receive( { type: ERenderMsg.Ready } );
		this.physics.Receive( { state: EPhysState.Ready } );
		await this.Pump();
	}

	/**
	 * One physics step snapshot with the given bodies/characters, as
	 * PhysicsWorker would post it.
	 */
	public Step(
		bodies: { id: number; pos: [number, number, number]; }[],
		characters: {
			id: number;
			onFloor: boolean;
			ground?: number;
			velocity?: [number, number, number];
		}[] = [],
		overlaps: number[] | null = null,
	): void {
		const bodyBuffer = new Float64Array( bodies.length * BODY_STRIDE );
		bodies.forEach( ( b, i ) => {
			bodyBuffer.set(
				[b.id, ...b.pos, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0],
				i * BODY_STRIDE,
			);
		} );
		const characterBuffer = new Float64Array(
			characters.length * CHARACTER_STRIDE,
		);
		characters.forEach( ( c, i ) => {
			characterBuffer.set(
				[
					c.id,
					c.onFloor ? 1 : 0,
					0,
					1,
					0,
					c.ground ?? 0,
					...( c.velocity ?? [0, 0, 0] ),
				],
				i * CHARACTER_STRIDE,
			);
		} );

		this.physics.Receive( {
			state: EPhysState.Step,
			step: 0,
			bodyCount: bodies.length,
			bodies: bodyBuffer.buffer,
			characterCount: characters.length,
			characters: characterBuffer.buffer,
			overlaps: overlaps ? new Int32Array( overlaps ) : null,
		} );
	}
}

/** The templates' DI entry points, as Games Sample's modules install them. */
export function TemplateInstallers(): Installer<IEngineContext>[] {
	return [
		new BlankInstaller(),
		new FirstPersonInstaller(),
		new CoinHuntInstaller(),
		new ThirdPersonInstaller(),
		new TopDownInstaller(),
	];
}

export function CreateRegistry(): SceneRegistry {
	const registry = new SceneRegistry();
	// The Games Sample project's scenes, in its order (see
	// Samples/GamesSample.cseproject).
	registry.Register( BouncingBallScene ).Register( CharacterTestScene )
		.Register( CoinHuntScene )
		.Register( ThirdPersonScene )
		.Register( TopDownScene );
	return registry;
}
