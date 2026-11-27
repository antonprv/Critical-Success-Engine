// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Contract } from "@cse/di";
import type { CSDataStream } from "@cse/datastream";
import type { CSEntityWorld } from "../Core/EntityWorld";
import type { FTimeInfo } from "../Core/EngineContext";
import type { CSDataAssets } from "../Data/DataAsset";
import type { CSSceneManager } from "../Scenes/SceneManager";
import type { CSMapLoader } from "../Scenes/CSMapLoader";
import type { CSInputService } from "../Services/InputService";
import type { CSRenderService } from "../Services/RenderService";
import type { CSSettingsService } from "../Services/SettingsService";
import type { CSUiService } from "../Services/UiService";
import type { CSSettingsStorage } from "../Storage/SettingsStorage";

// The core's subsystems as contracts: a component asks for the interface
// (`@Inject( IInputSubsystem ) private readonly _input!: IInputSubsystem;`),
// the container gives whatever implements it (CSEngineInstaller binds the
// engine's own). An interface is the public surface of the engine's class.
// The optional modules' contracts are theirs: Source/Modules/<Module>/
// Contracts.ts (IPhysicsSubsystem, ISdfWorld, IAudioSubsystem).

/** The public members of a class: what an interface of it promises. */
export type TPublicOf<T> = { [K in keyof T]: T[K] };

/** The player's input: actions, keys, the pointer (InputService). */
export type IInputSubsystem = TPublicOf<CSInputService>;
export const IInputSubsystem = Contract<IInputSubsystem>( "IInputSubsystem" );

/** The renderer: meshes, the camera, the environment (RenderService). */
export type IRenderSubsystem = TPublicOf<CSRenderService>;
export const IRenderSubsystem = Contract<IRenderSubsystem>(
	"IRenderSubsystem",
);

/** The page's HUD, toasts, loading screen (UiService). */
export type IUiSubsystem = TPublicOf<CSUiService>;
export const IUiSubsystem = Contract<IUiSubsystem>( "IUiSubsystem" );

/** The game's settings: the engine's and the game's own (CSSettingsService). */
export type ISettingsSubsystem = TPublicOf<CSSettingsService>;
export const ISettingsSubsystem = Contract<ISettingsSubsystem>(
	"ISettingsSubsystem",
);

/** What the player chose, kept between sessions (CSSettingsStorage). */
export type IStorage = TPublicOf<CSSettingsStorage>;
export const IStorage = Contract<IStorage>( "IStorage" );

/** The project's data assets (CSDataAssets). */
export type IDataAssets = TPublicOf<CSDataAssets>;
export const IDataAssets = Contract<IDataAssets>( "IDataAssets" );

/** Scenes: which one is loaded, loading another (CSSceneManager). */
export type IScenes = TPublicOf<CSSceneManager>;
export const IScenes = Contract<IScenes>( "IScenes" );

/** Resolves and loads an authored project map on the map worker. */
export type IMapLoader = Pick<CSMapLoader, "Load">;
export const IMapLoader = Contract<IMapLoader>( "IMapLoader" );

/** The entities (EntityWorld). */
export type IWorld = TPublicOf<CSEntityWorld>;
export const IWorld = Contract<IWorld>( "IWorld" );

/** Frame and step times. */
export type ITime = FTimeInfo;
export const ITime = Contract<ITime>( "ITime" );

/** The DataStream: tagged messages, TypeScript and C# alike. */
export type IDataStream = TPublicOf<CSDataStream>;
export const IDataStream = Contract<IDataStream>( "IDataStream" );

/** @deprecated Use TPublicOf. */
export type { TPublicOf as PublicOf };
