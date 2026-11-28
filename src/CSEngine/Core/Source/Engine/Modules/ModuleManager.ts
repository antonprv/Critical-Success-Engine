// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.


import { CSEventHub } from "../Core/EventHub.ts";

/**
 * Modules in the manner of Unreal Engine. A module is a class with
 * StartupModule / ShutdownModule (IModuleInterface), described by a descriptor
 * (name, type, loading phase, dependencies) and loaded on demand: its code is a
 * dynamic import, so Vite puts it in its own chunk, fetched only when the
 * module loads. Each thread (worker) has its own ModuleManager, as each Unreal
 * process has its own FModuleManager.
 */

/** Which builds load a module (EHostType). */
export const enum EModuleType {
	/** Everywhere. */
	Runtime = "Runtime",
	/** Only in the editor. */
	Editor = "Editor",
	/** In the editor and in development builds of the game. */
	Developer = "Developer",
}

/**
 * When a module loads during startup (ELoadingPhase), in order; None means only
 * on demand.
 */
export const enum EModuleLoadingPhase {
	EarliestPossible = "EarliestPossible",
	PostConfigInit = "PostConfigInit",
	PreEarlyLoadingScreen = "PreEarlyLoadingScreen",
	PreLoadingScreen = "PreLoadingScreen",
	PreDefault = "PreDefault",
	Default = "Default",
	PostDefault = "PostDefault",
	PostEngineInit = "PostEngineInit",
	None = "None",
}

export const LoadingPhases: readonly EModuleLoadingPhase[] = [
	EModuleLoadingPhase.EarliestPossible, EModuleLoadingPhase.PostConfigInit,
	EModuleLoadingPhase.PreEarlyLoadingScreen,
	EModuleLoadingPhase.PreLoadingScreen,
	EModuleLoadingPhase.PreDefault, EModuleLoadingPhase.Default,
	EModuleLoadingPhase.PostDefault,
	EModuleLoadingPhase.PostEngineInit,
];

/**
 * Which thread (realm) a module runs in: each has its own ModuleManager, as
 * each Unreal process has its own.
 */
export const enum EModuleThread {
	/** The page: the DOM, Vue, what is drawn over the game. */
	Main = "Main",
	/** The game logic worker: scenes, scripts. The default. */
	GameLogic = "GameLogic",
	/** Every thread (the engine module). */
	Any = "Any",
}

/**
 * What is being built and run: the game, or the editor (which also loads Editor
 * and Developer modules).
 */
export const enum EBuildTarget {
	Game = "Game",
	Editor = "Editor",
}

/** Why a load failed (EModuleLoadResult). */
export const enum EModuleLoadResult {
	Success = "Success",
	/** No module of that name is registered. */
	FileNotFound = "FileNotFound",
	/** The module is not for this target (an Editor module in the game). */
	FileIncompatible = "FileIncompatible",
	/** Its code could not be fetched (the chunk failed to load). */
	CouldNotBeLoadedByOS = "CouldNotBeLoadedByOS",
	/**
	 * StartupModule threw, a dependency failed, or the dependencies form a
	 * cycle.
	 */
	FailedToInitialize = "FailedToInitialize",
}

export const enum EModuleChangeReason {
	ModuleLoaded = "ModuleLoaded",
	ModuleUnloaded = "ModuleUnloaded",
}

/** IModuleInterface: override what the module needs. */
export class Module {
	/** The module was loaded: register what it provides. */
	public StartupModule(): void {
		/* hook */
	}

	/** The module is about to go away: undo StartupModule. */
	public ShutdownModule(): void {
		/* hook */
	}

	/** Complete asynchronous work before an orderly program exit. */
	public async PrepareForExit(): Promise<void> {
		/* hook */
	}

	public PostLoadCallback(): void {
		/* hook */
	}

	public PreUnloadCallback(): void {
		/* hook */
	}

	/** Whether it may be unloaded while the program runs. */
	public SupportsDynamicReloading(): boolean {
		return true;
	}

	public IsGameModule(): boolean {
		return false;
	}
}

/** FDefaultGameModuleImpl: the base of game modules. */
export class GameModule extends Module {
	public override IsGameModule(): boolean {
		return true;
	}
}

export interface FModuleDescriptor {
	Name: string;
	Type: EModuleType;
	LoadingPhase: EModuleLoadingPhase;
	/**
	 * Modules that must be loaded first: its public and private dependencies
	 * (from its <Name>.Build.ts, ModuleRules.ts).
	 */
	Dependencies?: string[];
	/** Of those, the ones modules depending on it see too. */
	PublicDependencies?: string[];
	/** Of those, the ones only it sees. */
	PrivateDependencies?: string[];
	/** The project's primary game module (IMPLEMENT_PRIMARY_GAME_MODULE). */
	Primary?: boolean;
	/** The thread it runs in (GameLogic when absent). */
	Thread?: EModuleThread;
	/**
	 * Fetches the module's code: `() => import("./MyModule")`, whose default
	 * export is the module class.
	 */
	Load: () => Promise<{ default: new () => Module; }>;
}

export interface FModuleStatus { Name: string; Type: EModuleType;
	LoadingPhase: EModuleLoadingPhase; IsLoaded: boolean; }
export interface FModuleLoadOutcome { Module: Module | null;
	Result: EModuleLoadResult; Reason: string; }
export interface FModuleFailure { Name: string; Result: EModuleLoadResult;
	Reason: string; }

export interface FModuleManagerOptions {
	Target?: EBuildTarget;
	/** The thread this manager belongs to (GameLogic when absent). */
	Thread?: EModuleThread;
	/**
	 * A development (not shipping) build: Developer modules load in the game
	 * too.
	 */
	Development?: boolean;
}

export type FModuleManagerEvents = {
	"modules-changed": [name: string, reason: EModuleChangeReason];
};

const CircularPrefix = "Circular dependency: ";

export class CSModuleManager {
	private static _instance: CSModuleManager | null = null;

	/** The manager of this thread (FModuleManager::Get()). */
	public static Get(): CSModuleManager {
		return CSModuleManager._instance ??= new CSModuleManager();
	}

	/**
	 * Creates this thread's manager with its options (before anything calls
	 * Get).
	 */
	public static Initialize( options: FModuleManagerOptions ): CSModuleManager {
		if ( CSModuleManager._instance ) {
			throw new Error( "This thread's ModuleManager already exists." );
		}
		return CSModuleManager._instance = new CSModuleManager( options );
	}

	public readonly Events = new CSEventHub<FModuleManagerEvents>();

	public readonly Target: EBuildTarget;

	public readonly Thread: EModuleThread;

	private readonly _development: boolean;

	private readonly _descriptors = new Map<string, FModuleDescriptor>();

	private readonly _loaded = new Map<string, Module>();

	private readonly _loading = new Map<string, Promise<FModuleLoadOutcome>>();

	private readonly _loadOrder: string[] = [];

	private _primary: string | null = null;

	public constructor( options: FModuleManagerOptions = {} ) {
		this.Target = options.Target ?? EBuildTarget.Game;
		this.Thread = options.Thread ?? EModuleThread.GameLogic;
		this._development = options.Development ?? false;
	}

	/**
	 * Makes a module known (what IMPLEMENT_MODULE and the descriptors do in
	 * Unreal).
	 */
	public Register( descriptor: FModuleDescriptor ): this {
		if ( this._descriptors.has( descriptor.Name ) ) {
			throw new Error(
				`A module named "${ descriptor.Name }" is already registered.`,
			);
		}
		if ( descriptor.Primary ) {
			if ( this._primary ) {
				throw new Error(
					`"${ this._primary }" is already the primary game module.`,
				);
			}
			this._primary = descriptor.Name;
		}
		this._descriptors.set( descriptor.Name, descriptor );
		return this;
	}

	public get PrimaryGameModule(): Module | null {
		return this._primary === null ? null : this._loaded.get( this._primary )
			?? null;
	}

	public IsModuleLoaded( name: string ): boolean {
		return this._loaded.has( name );
	}

	public QueryModule( name: string ): FModuleStatus | null {
		const descriptor = this._descriptors.get( name );

		return descriptor
			? {
				Name: name,
				Type: descriptor.Type,
				LoadingPhase: descriptor.LoadingPhase,
				IsLoaded: this._loaded.has( name ),
			}
			: null;
	}

	public QueryModules(): FModuleStatus[] {
		return [...this._descriptors.keys()].map(
			( name ) => this.QueryModule( name )!,
		);
	}

	/** The loaded module, or null (never loads: use LoadModule for that). */
	public GetModule<T extends Module = Module>(
		name: string,
	): T | null {
		return ( this._loaded.get( name ) as T | undefined ) ?? null;
	}

	public GetModuleChecked<T extends Module = Module>(
		name: string,
	): T {
		const module = this.GetModule<T>( name );

		if ( !module ) {
			throw new Error( `Module "${ name }" is not loaded.` );
		}
		return module;
	}

	public async LoadModule<T extends Module = Module>(
		name: string,
	): Promise<T | null> {
		return ( await this.LoadModuleWithFailureReason( name ) ).Module as T
			| null;
	}

	public async LoadModuleChecked<T extends Module = Module>(
		name: string,
	): Promise<T> {
		const outcome = await this.LoadModuleWithFailureReason( name );

		if ( !outcome.Module ) {
			throw new Error(
				`Module "${ name }" failed to load: ${ outcome.Reason }`,
			);
		}
		return outcome.Module as T;
	}

	public LoadModuleWithFailureReason( name: string ): Promise<
		FModuleLoadOutcome
	> {
		return this.LoadInternal( name, [] );
	}

	/**
	 * Loads every module of a phase this target allows; returns the ones that
	 * failed.
	 */
	public async LoadModulesForPhase( phase: EModuleLoadingPhase ): Promise<
		FModuleFailure[]
	> {
		if ( phase === EModuleLoadingPhase.None ) {
			return [];
		}
		const failures: FModuleFailure[] = [];

		for ( const descriptor of this._descriptors.values() ) {
			if ( descriptor.LoadingPhase !== phase
				|| this.IncompatibilityInternal( descriptor ) ) {
				continue;
			}
			const outcome = await this.LoadModuleWithFailureReason(
				descriptor.Name,
			);

			if ( !outcome.Module ) {
				failures.push(
					{
						Name: descriptor.Name,
						Result: outcome.Result,
						Reason: outcome.Reason,
					},
				);
			}
		}
		return failures;
	}

	/**
	 * Startup: every phase in order (what the engine loop does while it
	 * initialises).
	 */
	public async StartupPhases(): Promise<FModuleFailure[]> {
		const failures: FModuleFailure[] = [];

		for ( const phase of LoadingPhases ) {
			failures.push( ...await this.LoadModulesForPhase( phase ) );
		}
		return failures;
	}

	/**
	 * Unloads a module, unless it can't reload or a loaded module depends on
	 * it.
	 */
	public UnloadModule( name: string ): boolean {
		const module = this._loaded.get( name );

		if ( !module
			|| !module.SupportsDynamicReloading()
			|| this.HasLoadedDependentsInternal( name ) ) {
			return false;
		}
		this.ShutdownInternal( name, module );
		return true;
	}

	public async PrepareForExit(): Promise<void> {
		for ( const name of [...this._loadOrder].reverse() ) {
			await this._loaded.get( name )?.PrepareForExit();
		}
	}

	/** Program exit: every loaded module, in reverse load order. */
	public ShutdownAll(): void {
		for ( const name of [...this._loadOrder].reverse() ) {
			this.ShutdownInternal( name, this._loaded.get( name )! );
		}
	}

	//#region internals

	private IncompatibilityInternal( descriptor: FModuleDescriptor ): string | null {
		const thread = descriptor.Thread ?? EModuleThread.GameLogic;

		if ( thread !== EModuleThread.Any && thread !== this.Thread ) {
			return `${ descriptor.Name } runs on the ${ thread } thread, `
				+ `not ${ this.Thread }`;
		}
		const allowed = descriptor.Type === EModuleType.Runtime
			|| this.Target === EBuildTarget.Editor
			|| ( descriptor.Type === EModuleType.Developer
				&& this._development );

		return allowed
			? null
			: `${
				descriptor.Type
			} modules are not loaded in the ${ this.Target } target`;
	}

	private HasLoadedDependentsInternal( name: string ): boolean {
		return [...this._loaded.keys()].some(
			( loaded ) => this._descriptors.get( loaded )!.Dependencies
				?.includes( name ),
		);
	}

	private ShutdownInternal( name: string, module: Module ): void {
		module.PreUnloadCallback();
		module.ShutdownModule();
		this._loaded.delete( name );
		this._loadOrder.splice( this._loadOrder.indexOf( name ), 1 );
		this.Events.Emit(
			"modules-changed",
			name,
			EModuleChangeReason.ModuleUnloaded,
		);
	}

	// (Promises here, not Tasks: the Vite config loads this file, and loads no
	// TypeScript packages)
	private LoadInternal( name: string, stack: string[] ): Promise<FModuleLoadOutcome> {
		const loaded = this._loaded.get( name );

		if ( loaded ) {
			return Promise.resolve(
				{
					Module: loaded,
					Result: EModuleLoadResult.Success,
					Reason: "",
				},
			);
		}
		// A cycle is found on the stack before waiting on a load in progress
		// (which would wait for itself).
		if ( stack.includes( name ) ) {
			return Promise.resolve(
				Failed(
					EModuleLoadResult.FailedToInitialize,
					`${ CircularPrefix }${ [...stack, name].join( " -> " ) }`,
				),
			);
		}
		const pending = this._loading.get( name );

		if ( pending ) {
			return pending;
		}
		const loading = this.LoadFreshInternal( name, [...stack, name] )
			.finally( () => this._loading.delete( name ) );
		this._loading.set( name, loading );
		return loading;
	}

	private async LoadFreshInternal( name: string, stack: string[] ): Promise<
		FModuleLoadOutcome
	> {
		const descriptor = this._descriptors.get( name );

		if ( !descriptor ) {
			return Failed(
				EModuleLoadResult.FileNotFound,
				`No module named "${ name }" is registered`,
			);
		}
		const incompatible = this.IncompatibilityInternal( descriptor );

		if ( incompatible ) {
			return Failed( EModuleLoadResult.FileIncompatible, incompatible );
		}

		for ( const dependency of descriptor.Dependencies ?? [] ) {
			const outcome = await this.LoadInternal( dependency, stack );

			if ( outcome.Module ) {
				continue;
			}
			return outcome.Reason.startsWith( CircularPrefix )
				? outcome
				: Failed(
					EModuleLoadResult.FailedToInitialize,
					`Dependency "${ dependency }": ${ outcome.Reason }`,
				);
		}

		let ModuleClass: new () => Module;

		try {
			ModuleClass = ( await descriptor.Load() ).default;
		} catch ( error ) {
			return Failed(
				EModuleLoadResult.CouldNotBeLoadedByOS,
				`Its code could not be loaded: ${ ( error as Error ).message }`,
			);
		}
		const module = new ModuleClass();

		try {
			module.StartupModule();
		} catch ( error ) {
			return Failed(
				EModuleLoadResult.FailedToInitialize,
				`StartupModule failed: ${ ( error as Error ).message }`,
			);
		}
		this._loaded.set( name, module );
		this._loadOrder.push( name );
		module.PostLoadCallback();
		this.Events.Emit(
			"modules-changed",
			name,
			EModuleChangeReason.ModuleLoaded,
		);
		return {
			Module: module, Result: EModuleLoadResult.Success, Reason: "",
		};
	}

	//#endregion
}

const Failed = (
	Result: EModuleLoadResult,
	Reason: string,
): FModuleLoadOutcome => ( { Module: null, Result, Reason } );

/** @deprecated Use EModuleType. */
export { EModuleType as ModuleType };

/** @deprecated Use EModuleLoadingPhase. */
export { EModuleLoadingPhase as LoadingPhase };

/** @deprecated Use EModuleThread. */
export { EModuleThread as ModuleThread };

/** @deprecated Use EBuildTarget. */
export { EBuildTarget as BuildTarget };

/** @deprecated Use EModuleLoadResult. */
export { EModuleLoadResult as ModuleLoadResult };

/** @deprecated Use EModuleChangeReason. */
export { EModuleChangeReason as ModuleChangeReason };

/** @deprecated Use FModuleDescriptor. */
export type { FModuleDescriptor as ModuleDescriptor };

/** @deprecated Use FModuleStatus. */
export type { FModuleStatus as ModuleStatus };

/** @deprecated Use FModuleLoadOutcome. */
export type { FModuleLoadOutcome as ModuleLoadOutcome };

/** @deprecated Use FModuleFailure. */
export type { FModuleFailure as ModuleFailure };

/** @deprecated Use FModuleManagerOptions. */
export type { FModuleManagerOptions as ModuleManagerOptions };

/** @deprecated Use FModuleManagerEvents. */
export type { FModuleManagerEvents as ModuleManagerEvents };

/** @deprecated Use CSModuleManager. */
export { CSModuleManager as ModuleManager };

/** @deprecated Use Module. */
export { Module as ModuleInterface };

/** @deprecated Use GameModule. */
export { GameModule as CSGameModule };

/** @deprecated Use Module. */
export { Module as CSModule };
