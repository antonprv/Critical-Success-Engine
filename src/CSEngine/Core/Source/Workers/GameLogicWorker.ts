// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSDataAssets } from "../Engine/Data/DataAsset";
import type EngineModule from "../Engine/EngineModule";
import { CSModuleManager } from "../Engine/Modules/ModuleManager";
import { InitEngine } from "../Engine/Modules/Plugins";
import {
	CSIndexedDbBackend,
	CSSettingsStorage,
} from "../Engine/Storage/SettingsStorage";
import { CSGameLogicRuntime } from "../Engine/Runtime/GameLogicRuntime";
import { ExposePerf } from "../Engine/Diagnostics/PerfProbe";
import { AttachDiagnostics } from "../Engine/Diagnostics/DiagnosticsAgent";
import { CSLogger } from "../Logging/Logger";
import { Part as CSharpPart } from "virtual:cse/part/CSharpGameLogic";
import { MapAssets } from "virtual:cse/project";
import { Components } from "virtual:cse/script-components";
import {
	RegisterScriptComponents,
} from "../Engine/Scenes/ScriptComponentRegistration";
import { CSTask } from "@cse/task";
import { ScriptsWasmUrl } from "./Common/ScriptsWasmUrl";
import {
	EngineModules, GameProject, HasCSharpScripts, InstalledPlugins,
} from "../Project";
import type {
	FGameLogicToMainMessage, FMainToGameLogicMessage,
} from "./Protocol/GameLogicProtocol";
import { EGameLogicMsg } from "./Common/CommonEnums";
import { WorkerScope } from "./Common/WorkerScope";

/**
 * Thin shell: starts this thread's modules (the engine, then the project with
 * the game as its primary module), receives the four ports from the main
 * thread, hands them to CSGameLogicRuntime once the modules are up, and
 * forwards messages.
 */

// Own static buffer per realm - App.ts's timer doesn't flush this one.
CSLogger.SetupAutoFlush();

const modules = CSModuleManager.Get();
let exitPreparation: Promise<void> | undefined;

for ( const module of EngineModules ) {
	modules.Register( module );
}
// What the player chose (settings, rebound controls), kept between sessions:
// IndexedDB, one database per project.
const storage = new CSSettingsStorage(
	new CSIndexedDbBackend( `cse:${ GameProject.Name }` ),
);
const started = CSTask.WhenAll(
	[InitEngine( GameProject, InstalledPlugins, modules ), storage.Open()],
).then( ( [{ Errors, Failures }] ) => {
	for ( const error of Errors ) {
		CSLogger.LogError( `[GameLogicWorker] ${ error }` );
	}
	for ( const failure of Failures ) {
		CSLogger.LogError(
			`[GameLogicWorker] Module "${ failure.Name }" failed to `
				+ `load: ${ failure.Reason }`,
		);
	}
	if ( storage.Problem ) {
		CSLogger.LogWarning(
			"[GameLogicWorker] The player's settings are kept in memory only "
				+ `(${ storage.Problem })`,
		);
	}
	return modules.GetModuleChecked<EngineModule>( "Engine" );
} );

let runtime: CSGameLogicRuntime | null = null;

/** The console's link (stat overlays, the profiler). */
const diagnostics = AttachDiagnostics( "GameLogic" );
/**
 * Messages that arrive after Init, while the modules are still starting:
 * delivered in order once the runtime exists.
 */
let waiting: FMainToGameLogicMessage[] | null = null;
let boot: Promise<void> | undefined;

// IMPORTANT: addEventListener, NOT `self.onmessage = ...`: dotnet.js (the
// project's C# scripts load in this worker) takes a worker that already has an
// onmessage handler for a plain one, and its `create()` then never settles (see
// PhysicsWorker.ts).
self.addEventListener(
	"message",
	( event: MessageEvent<FMainToGameLogicMessage> ) => {
		const message = event.data;

		if ( message.type === EGameLogicMsg.Init ) {
			waiting = [];
			boot = Promise.resolve( started ).then( async ( engine ) => {
				await RegisterScriptComponents(
					engine.Scenes,
					modules,
					Components,
				);
				// The project's data assets sit next to the page: fetch them
				// all before the game starts. One that can't be read is logged
				// by name (and names itself again when the game asks for it).
				const base = message.baseUrl;
				const urls = Object.fromEntries(
					Object.entries( engine.ProjectData )
						.map(
							( [id, url] ) => (
								[id, base ? new URL( url, base ).href : url]
							),
						),
				);
				const data = new CSDataAssets( urls, async ( url ) => {
					const response = await fetch( url );

					if ( !response.ok ) {
						throw new Error( `HTTP ${ response.status }` );
					}
					return response.text();
				} );
				await data.Preload()
					.catch(
						( error: Error ) => CSLogger.LogError(
							`[GameLogicWorker] ${ error.message }`,
						),
					);
				const csharp = CSharpPart;

				runtime = new CSGameLogicRuntime(
					{
						render: message.renderPort,
						...message.baseUrl
							? { assetBase: message.baseUrl }
							: {},
						...message.physicsPort
							? {
								physics: message.physicsPort,
								physicsRemote: message.physicsRemote ?? false,
							}
							: {},
						...message.audioPort
							? { audio: message.audioPort }
							: {},
						ui: message.uiPort,
						...message.sdfPort ? { sdf: message.sdfPort } : {},
					},
					engine.Scenes,
					engine.Channels,
					engine.ProjectInput,
					storage,
					data,
					// (a project with C# scripts has the module: the build
					// says so)
					HasCSharpScripts && csharp
						? () => csharp.Load(
							ScriptsWasmUrl( self.location?.href, __DEV__ ),
						)
						: null,
					engine.Installers,
					MapAssets,
				);
				runtime.StartScene = message.startScene ?? null;
				runtime.OnGameplayWorkersNeeded = ( sceneId ) => {
					const request: FGameLogicToMainMessage = {
						type: "gameplay-workers-needed", sceneId,
					};
					WorkerScope().postMessage( request );
				};
				runtime.OnFramePauseReady = ( token ) => {
					const reply: FGameLogicToMainMessage = {
						type: "frame-pause-ready", token,
					};
					WorkerScope().postMessage( reply );
				};
				const context = runtime.Context;

				ExposePerf( "GameLogic", runtime.Perf, () => ( {
					readinessVersion: 1,
					sceneId: context.Scenes.CurrentSceneId,
					loading: context.Scenes.IsLoading,
					playing: context.Input.CapturePlayerInput,
				} ) );
				diagnostics.Options.Perf = runtime.Perf;
				for ( const queued of waiting!.splice( 0 ) ) {
					runtime.HandleMainMessage( queued );
				}
				return runtime.Boot();
			} );
			void boot.catch(
				( error ) => CSLogger.LogException(
					error,
					"[GameLogicWorker] boot failed:",
				),
			);
		} else if ( message.type === EGameLogicMsg.PrepareForExit ) {
			exitPreparation ??= ( boot
				?? Promise.reject( new Error( "Game has not started" ) ) )
				.then( () => modules.PrepareForExit() ).finally( () => {
					exitPreparation = undefined;
				} );
			void exitPreparation.then(
				() => message.reply.postMessage( null ),
				error => message.reply.postMessage( String( error ) ),
			).finally( () => message.reply.close() );
		} else if ( runtime ) {
			runtime.HandleMainMessage( message );
		} else {
			waiting?.push( message );
		}
	},
);
