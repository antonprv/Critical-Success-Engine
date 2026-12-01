// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSTask, CSTaskCompletionSource } from "@cse/task";

import { CSLogger } from "../../Logging/Logger";
import { Trace } from "../Diagnostics/Trace";
import type { IEngineContext } from "../Core/EngineContext";
import type { FSceneManifest } from "../Core/EntityManifest";
import { WithTimeout } from "../Core/SyncTracker";
import type { CSSceneRegistry } from "./SceneRegistry";
import { CSMapLoader } from "./CSMapLoader";
import { IMapLoader } from "../DI/Contracts";
import { ReadSceneGravity, ToRuntimeScene } from "./SceneCoordinates";
import type { FVec3Tuple } from "../Math/Vec3";
import type { FFlatTransform } from "../../Workers/Protocol/TransformProtocol";
import { CSharpComponent } from "../Components/CSharp";
import { CopyInspectorSnapshot, type FInspectorSnapshotValue } from "../../Workers/Protocol/InspectorSnapshot";
import { ApplyPlayMethodBody } from "../Runtime/ScriptMethodHotReload";

export interface FScenePoseSnapshot {
	sceneId: string;
	/** Scoped request identified a different loaded scene; not an empty scene. */
	sceneMismatch?: true;
	entities: {
		sourceIndex: number;
		localEntityId: string | undefined;
		pose: FFlatTransform;
	}[];
}

/** Authored identity only; no transform reads or coordinate payload. */
export interface FSceneMembershipSnapshot {
	sceneId: string;
	membershipOnly: true;
	sceneMismatch?: true;
	membershipRevision?: string;
	membershipUnchanged?: true;
	entities: {
		sourceIndex: number;
		localEntityId: string | undefined;
	}[];
}

export type FScenePreviewSnapshot = FScenePoseSnapshot | FSceneMembershipSnapshot;

/**
 * Loads one scene at a time. Unloading cannot race: destroy every entity, have
 * physics and render wipe their worlds and wait for both acks (the ports are
 * FIFO), spawn the new scene, then report finished so the UI hands control
 * back.
 */
export class CSSceneManager {
	private readonly _registry: CSSceneRegistry;

	private _engine!: IEngineContext;

	private _currentId: string | null = null;

	private _loading = false;

	private bMenuOnly = false;

	private _authoredEntityIds: number[] | null = null;

	private _membershipCache: {
		Ids: readonly number[];
		Revision: string;
		Entities: FSceneMembershipSnapshot["entities"];
	} | null = null;

	public constructor(
		registry: CSSceneRegistry,
		public readonly MapLoader = new CSMapLoader( [], "" ),
	) {
		this._registry = registry;
	}

	/**
	 * Two-phase construction: the context owns the manager, the manager needs
	 * the context.
	 */
	public Attach( engine: IEngineContext ): void {
		this._engine = engine;
	}

	public get IsMenuOnly(): boolean {
		return this.bMenuOnly;
	}

	public get CurrentSceneId(): string | null {
		return this._currentId;
	}

	/**
	 * While true the runtime skips scripts and physics snapshots (the world is
	 * being rebuilt).
	 */
	/** One-time readiness gate for the first scene that needs gameplay. */
	public PrepareGameplay: ( ( sceneId: string ) => Promise<void> )
		| null = null;

	/**
	 * Called as a scene starts loading, after the last one is gone (the game
	 * logic runtime makes the scene's DI container here).
	 */
	public OnBeginScene: ( ( manifest: FSceneManifest ) => void ) | null = null;

	public get IsLoading(): boolean {
		return this._loading;
	}

	/**
	 * Replaces one live method body during Play. A missing method, a body
	 * that does not compile, or a scene that is not playing keeps the last
	 * body. The scene and its entities stay as they are.
	 */
	public ApplyMethodBody(
		componentName: string, methodName: string, body: string,
	): "applied" | "deferred" {
		return ApplyPlayMethodBody(
			this._loading,
			this._currentId,
			this._engine.World.Entities,
			componentName,
			methodName,
			body,
		);
	}

	public CaptureInspectorField(
		sceneId: string, sourceIndex: number, localEntityId: string,
		componentName: string, field: string, managed = false,
	): { value: FInspectorSnapshotValue } | null {
		if ( this._loading || this._currentId !== sceneId || !localEntityId ) return null;
		const id = this._authoredEntityIds?.[sourceIndex];
		const entity = id === undefined ? undefined : this._engine.World.Get( id );
		if ( !entity || entity.IsDestroyed || entity.LocalEntityId !== localEntityId ) return null;
		if ( managed ) {
			const matches = entity.Components.filter( ( component ): component is CSharpComponent =>
				component instanceof CSharpComponent && component.Class === componentName );
			const scriptId = matches.length === 1 ? matches[0]!.ScriptId : 0;
			const scripts = this._engine.Scripts;

			if ( !scriptId || !scripts ) {
				return null;
			}
			const enumName = scripts.ReadInspectorEnum( scriptId, field );

			if ( enumName !== null ) {
				return CopyInspectorSnapshot( enumName );
			}
			const json = scripts.ReadInspectorCollection( scriptId, field );

			// A 16,384-code-unit text budget can expand sixfold through JSON
			// escaping.
			if ( json === null || json.length > 110_000 ) {
				return null;
			}
			try {
				const value: unknown = JSON.parse( json );

				return value === null ? null : CopyInspectorSnapshot( value );
			} catch {
				return null;
			}
		}
		const matches = entity.Components.filter( component =>
			!( component instanceof CSharpComponent ) && component.constructor.name === componentName );
		if ( matches.length !== 1 ) return null;
		const value: unknown = Object.getOwnPropertyDescriptor( matches[0]!, field )?.value;
		return CopyInspectorSnapshot( value );
	}

	/** Detached Blender poses in loaded manifest order. */
	public CaptureAuthoredPoses( expectedSceneId?: string ): FScenePoseSnapshot | null;
	public CaptureAuthoredPoses( expectedSceneId: string | undefined, membershipOnly: boolean | undefined, knownMembershipRevision?: string ): FScenePreviewSnapshot | null;
	public CaptureAuthoredPoses( expectedSceneId?: string, membershipOnly = false, knownMembershipRevision?: string ): FScenePreviewSnapshot | null {
		const ids = this._authoredEntityIds;

		if ( this._loading || this._currentId === null || !ids ) {
			return null;
		}
		if ( expectedSceneId !== undefined && expectedSceneId !== this._currentId ) {
			return { sceneId: this._currentId, sceneMismatch: true, entities: [] };
		}
		if ( membershipOnly ) {
			if ( knownMembershipRevision !== undefined ) {
				return this.CaptureMembershipInternal(
					ids, this._currentId, knownMembershipRevision,
				);
			}
			const snapshot: FSceneMembershipSnapshot = {
				sceneId: this._currentId, membershipOnly: true, entities: [],
			};

			for ( const [sourceIndex, id] of ids.entries() ) {
				const entity = this._engine.World.Get( id );

				if ( !entity || entity.IsDestroyed || !entity.HasTransform ) {
					continue;
				}
				snapshot.entities.push( { sourceIndex, localEntityId: entity.LocalEntityId } );
			}
			return snapshot;
		}
		const snapshot: FScenePoseSnapshot = {
			sceneId: this._currentId, entities: [],
		};

		for ( const [sourceIndex, id] of ids.entries() ) {
			const entity = this._engine.World.Get( id );

			if ( !entity || entity.IsDestroyed || !entity.HasTransform ) {
				continue;
			}
			const pose = entity.Transform;
			snapshot.entities.push( {
				sourceIndex,
				localEntityId: entity.LocalEntityId,
				pose: [...pose.Position.ToTuple(), ...pose.Rotation.ToTuple()],
			} );
		}
		return snapshot;
	}

	/** Exact ordered comparison; only materialize a new list on change. */
	private CaptureMembershipInternal(
		ids: readonly number[], sceneId: string, known: string,
	): FSceneMembershipSnapshot {
		const previous = this._membershipCache?.Ids === ids
			? this._membershipCache : null;
		let changed: FSceneMembershipSnapshot["entities"] | null = previous
			? null : [];
		let count = 0;

		for ( let sourceIndex = 0; sourceIndex < ids.length; sourceIndex++ ) {
			const entity = this._engine.World.Get( ids[sourceIndex]! );

			if ( !entity || entity.IsDestroyed || !entity.HasTransform ) {
				continue;
			}
			const localEntityId = entity.LocalEntityId;
			const old = previous?.Entities[count];

			if ( !changed && ( old?.sourceIndex !== sourceIndex
				|| old.localEntityId !== localEntityId ) ) {
				changed = previous!.Entities.slice( 0, count );
			}
			changed?.push( { sourceIndex, localEntityId } );
			count++;
		}
		if ( !changed && count !== previous!.Entities.length ) {
			changed = previous!.Entities.slice( 0, count );
		}
		const cache = changed ? {
			Ids: ids, Revision: crypto.randomUUID(), Entities: changed,
		} : previous!;

		this._membershipCache = cache;
		const snapshot: FSceneMembershipSnapshot = {
			sceneId, membershipOnly: true,
			membershipRevision: cache.Revision, entities: [],
		};

		if ( known === cache.Revision ) {
			snapshot.membershipUnchanged = true;
		} else {
			// A caller must not be able to mutate the comparison cache.
			snapshot.entities = cache.Entities.map( member => ( { ...member } ) );
		}
		return snapshot;
	}

	public async Load( sceneId: string ): Promise<void> {
		await this.TryLoad( sceneId );
	}

	/**
	 * Reports whether the scene completed loading, including startup scripts.
	 */
	public async TryLoad( sceneId: string ): Promise<boolean> {
		if ( this._loading ) {
			return false;
		}

		const source = this._registry.Get( sceneId );
		const asset = this._registry.GetMap( sceneId );

		if ( !source && !asset ) {
			this._engine.Ui.LoadFailed(
				sceneId,
				`Unknown scene "${ sceneId }".`,
			);
			return false;
		}

		this._loading = true;
		Trace.Mark( "scene.load.begin" );
		try {
			const authored = asset
				? this._registry.ResolveMapManifest(
					await this._engine.Container!
						.Resolve( IMapLoader ).Load( sceneId ),
				)
				: source!;

			if ( asset && this._currentId === null
				&& this._engine.World.Count === 0
				&& authored.entities.length === 0
				&& !authored.sdf && !authored.clearColor
				&& !authored.probeLighting
				&& !authored.gravity && !authored.input
				&& !authored.installer ) {
				this.bMenuOnly = true;
				this._authoredEntityIds = [];
				this.FinishLoadInternal( sceneId, authored.cursor ?? "free" );
				return true;
			}

			const manifest = ToRuntimeScene( authored );
			const gravity = ReadSceneGravity( authored );

			if ( this.PrepareGameplay ) {
				await this.PrepareGameplay( sceneId );
				this.PrepareGameplay = null;
			}

			if ( asset ) {
				for ( const entity of manifest.entities ) {
					for ( const component of entity.components ) {
						// Validated map components always have props.
						const pending = component.type.PrepareMapProps?.(
							component.props!, entity.components,
							this._engine.Render,
						);

						if ( pending ) {
							component.props = await pending;
						}
					}
				}
			}

			this.bMenuOnly = false;
			await this.UnloadInternal( sceneId );
			this.OnBeginScene?.( manifest );
			await this.ResetSubsystemsInternal( sceneId, manifest, gravity );
			// The project's input manifest this scene plays with (a project of
			// several games switches here); else the default.
			const input = manifest.input ?? this._engine.Input.System.Default;

			if ( input ) {
				this._engine.Input.System.UseManifest( input );
			}
			await this.WaitForSdfInternal( sceneId, manifest );
			const ids = await this.SpawnEntitiesInternal( sceneId, manifest );
			await this.StartScriptsInternal( sceneId );
			this._authoredEntityIds = ids;
			// Physics can emit initial trigger enters as soon as bodies arrive.
			// Publish them only after loading stops discarding physics steps.
			this._loading = false;
			this._engine.Physics.Flush();
			this.FinishLoadInternal( sceneId, manifest.cursor ?? "locked" );
			return true;
		} catch ( error ) {
			CSLogger.LogException(
				error,
				`[SceneManager] loading "${ sceneId }" failed:`,
			);
			this._engine.Ui.LoadFailed(
				sceneId,
				error instanceof Error ? error.message : String( error ),
			);
			return false;
		} finally {
			this._loading = false;
			// Completion includes failure, not only successful readiness.
			Trace.Mark( "scene.load.end" );
		}
	}

	private async UnloadInternal( sceneId: string ): Promise<void> {
		this._authoredEntityIds = null;
		this._membershipCache = null;
		this._engine.Ui.LoadProgress(
			sceneId,
			`Unloading ${ this._currentId ?? "previous scene" }…`,
			0.05,
		);
		await Yield();
		this._engine.World.DestroyAll();
		this._engine.Ui.ClearHud();
		// the scene's own settings go with it (the player's values stay)
		this._engine.Settings.ClearScene();
	}

	/**
	 * Physics and render wipe their worlds; their acks (FIFO ports) mean
	 * nothing from the old scene is still queued.
	 */
	private async ResetSubsystemsInternal(
		sceneId: string,
		manifest: FSceneManifest,
		gravity: FVec3Tuple,
	): Promise<void> {
		this._engine.Ui.LoadProgress(
			sceneId,
			"Resetting physics and renderer…",
			0.2,
		);
		this._engine.Render.ClearScene();
		this._engine.Render.MainCamera = null;
		// the SDF worker starts on the new world (its chunks carry the scene's
		// epoch: render and physics drop the old scene's)
		this._engine.Sdf.Load( manifest.sdf ?? null );
		this._engine.Render.SetEnvironment(
			manifest.clearColor ?? [0.08, 0.1, 0.14], manifest.probeLighting,
		);

		const resets = CSTask.WhenAll( [
			this._engine.Physics.ResetWorld( { gravity } ),
			this._engine.Render.Sync(),
		] ).then( () => undefined );

		// Physics never answers if its wasm module failed to load - don't hang
		// the loading screen forever.
		if ( !( await WithTimeout( resets, 10_000 ) ) ) {
			CSLogger.LogWarning(
				"[SceneManager] physics/render did not acknowledge the reset "
					+ `in time; continuing "${ sceneId }" anyway.`,
			);
		}
	}

	/**
	 * Bodies must not spawn before the ground they stand on: waits until the
	 * SDF worker has meshed the area around the scene's start (it is meshed
	 * for physics and render together).
	 */
	private async WaitForSdfInternal(
		sceneId: string,
		manifest: FSceneManifest,
	): Promise<void> {
		if ( !manifest.sdf ) {
			return;
		}
		this._engine.Ui.LoadProgress(
			sceneId,
			"Building the SDF world…",
			0.25,
		);
		const ready = this._engine.Sdf.WhenMeshed();

		if ( !( await WithTimeout( ready, 30_000 ) ) ) {
			this._engine.Ui.LoadProgress(
				sceneId, "Still building the SDF world…", 0.25,
			);
			// A slow stream must not release bodies onto incomplete collision
			// meshes. Bound an unresponsive worker separately from the initial
			// progress notice (five minutes in total).
			if ( !( await WithTimeout( ready, 270_000 ) ) ) {
				throw new Error(
					"The SDF world did not become ready in time.",
				);
			}
		}
		if ( this._engine.Sdf.LoadError !== null ) {
			throw new Error(
				"The SDF world failed to load: " + this._engine.Sdf.LoadError,
			);
		}
		this._engine.Ui.LoadProgress(
			sceneId,
			"Compiling shaders…",
			0.28,
		);
		const renderReady = this._engine.Render.Sync( true );

		if ( !( await WithTimeout( renderReady, 30_000 ) ) ) {
			this._engine.Ui.LoadProgress(
				sceneId, "Still preparing the SDF view…", 0.28,
			);
			if ( !( await WithTimeout( renderReady, 270_000 ) ) ) {
				throw new Error( "The SDF view did not become ready in time." );
			}
		}
	}

	private async SpawnEntitiesInternal(
		sceneId: string,
		manifest: FSceneManifest,
	): Promise<number[]> {
		const total = manifest.entities.length;
		const ids: number[] = [];

		for ( let i = 0; i < total; i++ ) {
			ids.push( this._engine.World.Spawn( manifest.entities[i]! ).Id );
			if ( i % 8 === 7 ) {
				this._engine.Ui.LoadProgress(
					sceneId,
					`Creating entities (${ i + 1 }/${ total })…`,
					0.3 + 0.6 * ( ( i + 1 ) / total ),
				);
				await Yield();
			}
		}
		return ids;
	}

	private async StartScriptsInternal( sceneId: string ): Promise<void> {
		this._engine.Ui.LoadProgress( sceneId, "Starting scripts…", 0.95 );
		await Yield();
		this._engine.World.FlushLifecycle();
		this._engine.Ui.LoadProgress( sceneId, "Compiling shaders…", 0.98 );
		if ( !( await WithTimeout(
			this._engine.Render.Sync( true ),
			30_000,
		) ) ) {
			CSLogger.LogWarning(
				"[SceneManager] the scene shaders did not compile in time; "
					+ `continuing "${ sceneId }" anyway.`,
			);
		}
	}

	private FinishLoadInternal(
		sceneId: string, cursor: NonNullable<FSceneManifest["cursor"]>,
	): void {
		this._currentId = sceneId;
		this._engine.Ui.LoadProgress( sceneId, "Done", 1 );
		this._engine.Ui.LoadFinished( sceneId, cursor );
	}
}

/** Legacy constructor name. Same function as {@link CSSceneManager}. */
export { CSSceneManager as SceneManager };

/**
 * Lets queued messages (progress updates) actually leave before the next chunk
 * of synchronous work.
 */
function Yield(): CSTask {
	const source = new CSTaskCompletionSource();
	setTimeout( () => source.TrySetResult(), 0 );
	return source.Task;
}

/** @deprecated Use FScenePoseSnapshot. */
export type { FScenePoseSnapshot as ScenePoseSnapshot };
