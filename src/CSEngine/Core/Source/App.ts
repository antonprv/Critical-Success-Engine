// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// This file intentionally has NO static import of the renderer. The entry
// chunk only carries Vue + Quasar (the UI that shows the loading screen); the
// heavy engine lives in workers, which fetch the renderer and the physics wasm
// themselves, off this thread, while the loading overlay is already visible.

import type EngineModule from "./Engine/EngineModule";
import { CSModuleManager, EModuleThread } from "./Engine/Modules/ModuleManager";
import { InitEngine } from "./Engine/Modules/Plugins";
import { EngineModules, GameProject, InstalledPlugins } from "./Project";
import { CreateUi } from "./Ui/CreateUi";
import { LinkPageUi } from "./Engine/Core/PageUi";
import { GameTitle } from "./Ui/Branding";
import { CSUiStore } from "./Ui/UiStore";
import { CSLogger } from "./Logging/Logger";
import {
	LinkEditorPreview, ReadEditorPreviewOrigin,
} from "./Workers/OrchestratorUtils/EditorPreview";
import { EditorPlayPreviewEvent } from "./Workers/Protocol/EditorPreviewProtocol";
import { LinkManagedCompilerPreview } from "./Workers/OrchestratorUtils/ManagedCompilerPreview";

if ( import.meta.hot && ReadEditorPreviewOrigin( window ) ) {
	import.meta.hot.send( EditorPlayPreviewEvent, {} );
}

// Main-thread only - flushes buffered logs to this server's /__cse/logs.
// and on tab close (no-op off localhost). See Logger.ts.
CSLogger.InitializeProjectLogSession( location.hash );
CSLogger.SetupAutoFlush();

const canvas = document.createElement( "canvas" );
canvas.style.width = "100%";
canvas.style.height = "100%";
canvas.style.display = "block";
canvas.style.outline = "none";
canvas.id = "gameCanvas";
document.body.appendChild( canvas );

const uiMount = document.createElement( "div" );
uiMount.id = "ui";
document.body.appendChild( uiMount );

// Vue + Quasar take over from the static first-paint splash in index.html.
const store = new CSUiStore();
// The page's menu and loading screen, for the plugin that draws them (the UI
// plugin, as UI documents).
LinkPageUi( store, GameTitle );
document.title = GameTitle;
// Keep the player's settings as long as the browser allows: ask for persistent
// storage (best effort, no headers needed; only the page may ask). Safari still
// clears a site's storage after 7 days of use without visiting it.
void navigator.storage?.persist?.()
	.then(
		( granted ) => CSLogger.LogInfo(
			`[App] Persistent storage ${ granted ? "granted" : "not granted" }`,
		),
		() => undefined,
	);
CreateUi( store, uiMount );
document.getElementById( "boot-splash" )?.remove();

async function Boot(): Promise<void> {
	store.State.loading.label = "Starting workers…";
	store.State.loading.fraction = 0.02;

	// The page is a thread of its own: its modules (the engine, plugins' page
	// halves such as the UI host) start here.
	const modules = CSModuleManager.Initialize( { Thread: EModuleThread.Main } );

	for ( const module of EngineModules ) {
		modules.Register( module );
	}
	const { Errors, Failures } = await InitEngine(
		GameProject,
		InstalledPlugins,
		modules,
	);

	for ( const error of Errors ) {
		CSLogger.LogError( `[App] ${ error }` );
	}
	for ( const failure of Failures ) {
		CSLogger.LogError(
			`[App] Module "${ failure.Name }" failed to `
				+ `load: ${ failure.Reason }`,
		);
	}

	// Orchestrator's own module graph is tiny; the real network+parse cost
	// happens inside the workers.
	const { CSGameOrchestrator } = await import( "./Workers/Orchestrator" );
	const orchestrator = new CSGameOrchestrator(
		canvas,
		__DEV__,
		store,
		modules.GetModuleChecked<EngineModule>( "Engine" ).Channels,
		__CSE_CONSOLE__,
	);
	LinkEditorPreview( orchestrator );
	const editorOrigin = ReadEditorPreviewOrigin( window );
	const playToken = new URLSearchParams( location.hash.slice( 1 ) ).get( "cse-log-session" );

	if ( import.meta.hot && editorOrigin && playToken && /^[a-f0-9]{64}$/u.test( playToken ) ) {
		LinkManagedCompilerPreview( orchestrator, import.meta.hot, window, editorOrigin, playToken );
	}
	const desktop = ( window as Window & {
		cseDesktop?: { OnExitRequested?: ( shutdown: () => Promise<void> ) => void; };
	} ).cseDesktop;
	desktop?.OnExitRequested?.( () => orchestrator.Shutdown() );

	// From here on the loading screen is driven by UiWorker (scene loading
	// progress), not by this file.
}

Boot().catch( ( error ) => {
	CSLogger.LogException( error );
	store.State.loading.label = "Failed to start. Please refresh.";
} );
