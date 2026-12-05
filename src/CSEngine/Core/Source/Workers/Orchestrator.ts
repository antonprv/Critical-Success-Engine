// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSChannelHub } from "../Engine/Core/Channels";
import type { FScenePoseSnapshot, FScenePreviewSnapshot } from "../Engine/Scenes/SceneManager";
import type { CSUiStore } from "../Ui/UiStore";
import type { CSDevConsoleBridge } from "./OrchestratorUtils/DevConsoleBridge";
import { CSDomInputBridge } from "./OrchestratorUtils/DomInputBridge";
import { CSGameWorkers } from "./OrchestratorUtils/GameWorkers";
import { CSUiBridge } from "./OrchestratorUtils/UiBridge";
import { EGameLogicMsg } from "./Common/CommonEnums";
import type { FInspectorFieldRequest, FMainToGameLogicMessage } from "./Protocol/GameLogicProtocol";
import type { FManagedHotReloadDelta, FManagedHotReloadResult } from "./Protocol/GameLogicProtocol";
import type { FInspectorSnapshotValue } from "./Protocol/InspectorSnapshot";

/**
 * Composition root of the five workers. Holds no game state: gameplay belongs
 * in GameLogicWorker.
 */
export class CSGameOrchestrator {
	private readonly _workers: CSGameWorkers;

	private readonly _inputBridge: CSDomInputBridge;

	private readonly _uiBridge: CSUiBridge;

	public constructor(
		canvas: HTMLCanvasElement,
		devMode: boolean,
		uiStore: CSUiStore,
		channels?: CSChannelHub,
		console = false,
	) {
		this._workers = new CSGameWorkers( canvas, devMode );
		this._inputBridge = new CSDomInputBridge( this._workers, canvas );
		this._uiBridge = new CSUiBridge(
			this._workers,
			canvas,
			uiStore,
			channels,
		);
		// dev, Dev and Test builds: the developer console (`~`), the stat
		// overlays, the profiler - a chunk of its own, not in a Prod build
		// (__CSE_CONSOLE__ is false there: the branch and its import go)
		this.Console = __CSE_CONSOLE__ && console
			? import( "./OrchestratorUtils/DevConsoleBridge" ).then(
				( { CSDevConsoleBridge } ) => {
					const bridge = new CSDevConsoleBridge(
						this._workers,
						() => this._inputBridge.ReleaseAll(),
					);

					// the game's cheats come over the engine's channels
					if ( channels ) {
						bridge.LinkCheats( channels );
					}
					return bridge;
				},
			)
			: null;
	}

	/** The developer console's bridge, once its chunk is in (null: none). */
	public readonly Console: Promise<CSDevConsoleBridge> | null;

	/** Stop frames and physics, then suspend audio on confirmation. */
	public PauseFrames(): Promise<void> {
		return this._workers.FramePause.Pause();
	}

	public ResumeFrames(): void {
		this._workers.FramePause.Resume();
	}

	public CaptureAuthoredPoses( expectedSceneId?: string ): Promise<FScenePoseSnapshot | null>;
	public CaptureAuthoredPoses( expectedSceneId: string | undefined, membershipOnly: boolean | undefined, knownMembershipRevision?: string ): Promise<FScenePreviewSnapshot | null>;
	public CaptureAuthoredPoses( expectedSceneId?: string, membershipOnly = false, knownMembershipRevision?: string ): Promise<FScenePreviewSnapshot | null> {
		return this.RequestGameLogicSnapshot( reply => ( {
			type: EGameLogicMsg.CaptureAuthoredPoses, reply,
			...( expectedSceneId === undefined ? {} : { expectedSceneId } ),
			...( membershipOnly ? { membershipOnly: true } : {} ),
			...( membershipOnly && knownMembershipRevision !== undefined
				? { knownMembershipRevision } : {} ),
		} ) );
	}

	public CaptureInspectorField( request: FInspectorFieldRequest ): Promise<{ value: FInspectorSnapshotValue } | null> {
		return this.RequestGameLogicSnapshot( reply => ( {
			type: EGameLogicMsg.CaptureInspectorField, reply, request,
		} ) );
	}

	public ApplyMethodBody(
		componentName: string, methodName: string, body: string,
	): Promise<"applied" | "deferred" | null> {
		return this.RequestGameLogicSnapshot( reply => ( {
			type: EGameLogicMsg.ApplyMethodBody,
			reply, componentName, methodName, body,
		} ) );
	}

	public ManagedHotReloadIdentity(): Promise<string | null> {
		return this.RequestGameLogicSnapshot( reply => ( {
			type: EGameLogicMsg.ManagedHotReloadIdentity, reply,
		} ) );
	}

	public ApplyManagedHotReload( delta: FManagedHotReloadDelta ): Promise<FManagedHotReloadResult | null> {
		return this.RequestGameLogicSnapshot( reply => ( {
			type: EGameLogicMsg.ApplyManagedHotReload, reply, delta,
		} ) );
	}

	private RequestGameLogicSnapshot<T>( createRequest: ( reply: MessagePort ) => FMainToGameLogicMessage ): Promise<T | null> {
		const { port1, port2 } = new MessageChannel();

		return new Promise( ( resolve ) => {
			const finish = ( snapshot: T | null ) => {
				clearTimeout( timer );
				port1.close();
				resolve( snapshot );
			};
			const timer = setTimeout( () => finish( null ), 2000 );
			port1.onmessage = ( event: MessageEvent<T> ) => {
				finish( event.data );
			};
			port1.onmessageerror = () => finish( null );
			try {
				this._workers.GameLogicWorker.postMessage( createRequest( port2 ), [port2] );
			} catch {
				port2.close();
				finish( null );
			}
		} );
	}

	private _exit: Promise<void> | undefined;

	public DrainProjectLogs(): Promise<boolean> {
		return this._workers.DrainProjectLogs();
	}

	/** Await this before an application-controlled exit or navigation. */
	public Shutdown(): Promise<void> {
		return this._exit ??= this.RequestExitInternal().then( () => this.Dispose() )
			.catch( error => {
				this._exit = undefined;
				throw error;
			} );
	}

	private RequestExitInternal(): Promise<void> {
		const { port1, port2 } = new MessageChannel();

		return new Promise( ( resolve, reject ) => {
			const finish = ( error: string | null ) => {
				clearTimeout( timer );
				port1.close();
				if ( error !== null ) {
					reject( new Error( error ) );
				} else {
					resolve();
				}
			};
			const timer = setTimeout( () => finish( "Game exit timed out" ), 10_000 );
			port1.onmessage = ( event: MessageEvent<string | null> ) => finish( event.data );
			port1.onmessageerror = () => finish( "Invalid game exit reply" );
			try {
				const request: FMainToGameLogicMessage = {
					type: EGameLogicMsg.PrepareForExit, reply: port2,
				};
				this._workers.GameLogicWorker.postMessage( request, [port2] );
			} catch ( error ) {
				port2.close();
				finish( String( error ) );
			}
		} );
	}

	/** Immediately release the workers during teardown. */
	public Dispose(): void {
		this._workers.Dispose();
	}
}

/** @deprecated Use CSGameOrchestrator. */
export { CSGameOrchestrator as Orchestrator };
