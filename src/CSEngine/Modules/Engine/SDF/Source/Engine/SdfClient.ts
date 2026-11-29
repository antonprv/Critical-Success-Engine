// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSSdfEditList } from "../Edits/EditList";
import {
	CSSdfDynamicEdits,
	ESdfDynamicFlags,
	MAX_DYNAMIC_EDITS,
	type FSdfDynamicEdit,
	type FSdfDynamicInit,
} from "../Edits/SdfDynamicEdits";
import type { FSdfEdit, FSdfEditInit } from "../Edits/SdfEdit";
import { SplatEdit, type FSdfSplatInit } from "../Edits/SdfSplat";
import type { FSdfHit } from "../Field/SdfField";
import type { FSdfStandingOptions, FSdfStandingPlace } from "../Field/Standing";
import { FoldExcess } from "../World/SdfWorld";
import { PackAppliedDynamic, CSSdfDynamicHistory } from "./SdfDynamicHistory";
import type {
	FFromSdfWorker,
	FSdfDistanceResult,
	FSdfQuery,
	FSdfQueryResult,
	FSdfSceneDescriptor,
	FToSdfWorker,
	FSdfImpact,
	FSdfDynamicState,
	FSdfAppliedState,
} from "./SdfProtocol";

/**
 * The game's side of the SDF world, in GameLogic: only the recent edits (at
 * most MaxEdits; the oldest are folded - dropped here, merged into the base
 * in the SDF worker, which gets the folds in the deltas), ids handed out at
 * once, and questions answered by the SDF worker a frame later.
 */
export class CSSdfClient {
	/** The recent edits; replaced by every Load. */
	public Edits = new CSSdfEditList();

	/**
	 * The dynamic edits: never sent to the SDF worker, drawn by the renderer
	 * (TakeDynamic). Cleared by every Load.
	 */
	public readonly Dynamic = new CSSdfDynamicEdits();

	public MaxEdits = 32;

	/** The scene being shown (it grows with every Load). */
	public Epoch = 0;

	/** Whether the current scene's world is ready (and an error, if not). */
	public Loaded = false;

	public LoadError: string | null = null;

	/** Whether the current scene's first area has been meshed. */
	public Meshed = false;

	/**
	 * Where the scene starts after all: the place to stand its
	 * StartOnSurface found (null: none asked or none found).
	 */
	public Start: [ number, number, number ] | null = null;

	private _whenMeshed: Array<() => void> = [];

	/** The dynamic edits' version the SDF worker was last told about. */
	private _physicsVersion = 0;

	private _hadPhysics = false;

	private readonly _history = new CSSdfDynamicHistory();

	private _sampleTransport = false;

	private _renderVersion = -1;

	private _renderState: FSdfAppliedState | null | undefined;

	private _nextQuery = 1;

	private _nextImpact = 1;

	private readonly _held: Array<{ Token: number; Blob: number; }> = [];

	private _impacts: FSdfImpact[] = [];

	private readonly _waiting = new Map<
		number,
		( result: FSdfQueryResult ) => void
	>();

	public constructor(
		private readonly _post: (
			message: FToSdfWorker,
			transfer: Transferable[],
		) => void,
	) {
	}

	private _pauseRequest: { Token: number; Ready: () => void; } | undefined;

	public SetPaused(
		paused: boolean,
		request?: { Token: number; Ready: () => void; },
	): void {
		this._pauseRequest = request;
		const message: FToSdfWorker = { Type: "set-paused", Paused: paused };

		if ( request ) {
			message.Token = request.Token;
		}
		this._post( message, [] );
	}

	/** Shows a scene's SDF world (null: none). */
	public Load( scene: FSdfSceneDescriptor | null ): void {
		this.Epoch++;
		this.Edits = new CSSdfEditList();
		this.Dynamic.Clear();
		this._history.Clear();
		this._renderVersion = -1;
		this._renderState = undefined;
		this._held.length = 0;
		this._impacts = [];
		// a new scene's worker knows of none
		this._physicsVersion = this.Dynamic.Version;
		this._hadPhysics = false;
		this.MaxEdits = scene?.MaxEdits ?? 32;
		this.Loaded = false;
		this.LoadError = null;
		this.Meshed = false;
		this.AnswerInternal( null );
		if ( !scene ) {
			this.MarkMeshedInternal();
		}
		this._post( { Type: "load", Epoch: this.Epoch, Scene: scene }, [] );
	}

	/** Adds an edit; the oldest fold into the base past MaxEdits. */
	public Add( init: FSdfEditInit ): FSdfEdit {
		const edit = this.Edits.Add( init );

		FoldExcess( this.Edits, this.MaxEdits );
		return edit;
	}

	public Update(
		id: number,
		changes: Partial<Omit<FSdfEdit, "Id">>,
	): boolean {
		return this.Edits.Update( id, changes );
	}

	public Remove( id: number ): boolean {
		return this.Edits.Remove( id );
	}

	/**
	 * A splat sticks (SplatEdit): a real edit, kept with the recent ones and
	 * folded into the base when they are too many - so splats pile up as
	 * long as the game goes on.
	 */
	public Splat( splat: FSdfSplatInit ): FSdfEdit {
		return this.Add( SplatEdit( splat ) );
	}

	/** Adds a dynamic edit (at most MAX_DYNAMIC_EDITS at once). */
	public AddDynamic( init: FSdfDynamicInit ): FSdfDynamicEdit {
		if ( this.Dynamic.Count === MAX_DYNAMIC_EDITS && this._held.length ) {
			this.RemoveDynamic( this._held[0]!.Blob );
		}
		return this.Dynamic.Add( init );
	}

	/** Detaches a projectile's visual until its permanent edit is applied. */
	public HoldImpact( blob: number, edit: FSdfEdit ): boolean {
		if ( !this.Dynamic.Get( blob )
			|| this._held.some( ( held ) => held.Blob === blob ) ) {
			return false;
		}
		const token = this._nextImpact++;

		this._held.push( { Token: token, Blob: blob } );
		this._impacts.push( {
			Epoch: this.Epoch, Token: token, Bounds: this.Edits.Reach( edit ),
		} );
		return true;
	}

	public UpdateDynamic(
		id: number,
		changes: Partial<Omit<FSdfDynamicEdit, "Id">>,
	): boolean {
		return this.Dynamic.Update( id, changes );
	}

	public RemoveDynamic( id: number ): boolean {
		const index = this._held.findIndex( ( held ) => held.Blob === id );

		if ( index >= 0 ) {
			const token = this._held[index]!.Token;

			this._held.splice( index, 1 );
			const queued = this._impacts.findIndex(
				( impact ) => impact.Token === token,
			);

			if ( queued >= 0 ) {
				this._impacts.splice( queued, 1 );
			}
		}
		return this.Dynamic.Remove( id );
	}

	/**
	 * The dynamic edits packed for the renderer if they changed since the
	 * last call, else null.
	 */
	public TakeDynamic(): Float32Array | null {
		return this.Dynamic.TakeChanged() ? this.Dynamic.Packed() : null;
	}

	/** Retains a collider sample at its first completed raw physics step. */
	public RecordPhysicsState(
		step: number, epoch: number, state: FSdfAppliedState | null,
	): void {
		if ( this._history.Record( step, epoch, state, this.Epoch ) ) {
			this._sampleTransport = true;
		}
	}

	/**
	 * Physical edits follow installed state; visual-only edits stay authored.
	 */
	public TakeDynamicAt( epoch: number, step: number | null ): Float32Array
		| null {
		if ( !this._sampleTransport ) {
			return this.TakeDynamic();
		}
		const state = this._history.At( epoch, step );

		if ( this._renderVersion === this.Dynamic.Version
			&& this._renderState === state ) {
			return null;
		}
		this._renderVersion = this.Dynamic.Version;
		this._renderState = state;
		this.Dynamic.TakeChanged();
		return PackAppliedDynamic( this.Dynamic, state );
	}

	/**
	 * Once per game frame: sends the edits since the last call and where the
	 * world matters most (the camera or the player).
	 */
	public Tick( focus: [ number, number, number ] ): void {
		// (nothing changed: no buffer - a frame makes nothing to collect)
		const delta = this.Edits.HasDelta ? this.Edits.TakeDelta() : null;
		const dynamic = this.TakePhysicsInternal();
		const transfer: Transferable[] = delta ? [ delta ] : [];

		if ( dynamic ) {
			transfer.push( dynamic.Data.buffer, dynamic.Ids.buffer );
		}
		const message: Extract<FToSdfWorker, { Type: "tick"; }> = {
			Type: "tick", Delta: delta, Focus: focus,
			Dynamic: dynamic?.Data ?? null,
		};

		if ( dynamic ) {
			message.DynamicState = dynamic;
		}
		if ( this._impacts.length ) {
			message.Impacts = this._impacts;
			this._impacts = [];
		}
		this._post( message, transfer );
	}

	/**
	 * The dynamic edits the physics feels, packed, when they changed since
	 * the last tick (also when the last of them went: then none).
	 */
	private TakePhysicsInternal(): FSdfDynamicState | null {
		const dynamic = this.Dynamic;
		const has = dynamic.HasPhysics;

		if ( dynamic.Version === this._physicsVersion || ( !has
			&& !this._hadPhysics ) ) {
			this._physicsVersion = dynamic.Version;
			return null;
		}
		this._physicsVersion = dynamic.Version;
		this._hadPhysics = has;
		return {
			Version: dynamic.Version,
			Ids: new Uint32Array( dynamic.Edits.filter(
				( edit ) => ( edit.Flags & ESdfDynamicFlags.Physics ) !== 0,
			).map( ( edit ) => edit.Id ) ),
			Data: dynamic.PackedPhysics(),
		};
	}

	/** Where a ray meets the world (null: nowhere within tMax). */
	public Raycast(
		origin: [ number, number, number ],
		dir: [ number, number, number ],
		tMax: number,
	): Promise<FSdfHit | null> {
		return this.AskInternal( {
			Kind: "raycast",
			Origin: origin,
			Dir: dir,
			TMax: tMax,
		} ) as Promise<FSdfHit | null>;
	}

	/** The world's distance and material at a point (null: no world). */
	public Distance(
		point: [ number, number, number ],
	): Promise<FSdfDistanceResult | null> {
		return this.AskInternal( { Kind: "distance", Point: point } ) as Promise<
			FSdfDistanceResult | null
		>;
	}

	/**
	 * A place to stand near a point (FindStandingPlace; null: none within
	 * the radius) - where to put a player down on a fractal.
	 */
	public FindStandingPlace(
		near: [ number, number, number ],
		options: FSdfStandingOptions = {},
	): Promise<FSdfStandingPlace | null> {
		return this.AskInternal( {
			Kind: "standing",
			Near: near,
			Options: options,
		} ) as Promise<FSdfStandingPlace | null>;
	}

	/**
	 * Resolves once the current scene's first area has been meshed (at once
	 * without an SDF world, or when it failed to load).
	 */
	public WhenMeshed(): Promise<void> {
		return this.Meshed
			? Promise.resolve()
			: new Promise( ( resolve ) => this._whenMeshed.push( resolve ) );
	}

	/** A message from the SDF worker. */
	public Handle( message: FFromSdfWorker ): void {
		if ( message.Type === "pause-ready" ) {
			const request = this._pauseRequest;

			if ( request?.Token === message.Token ) {
				this._pauseRequest = undefined;
				request.Ready();
			}
			return;
		}
		if ( message.Type === "impact" ) {
			if ( message.Epoch === this.Epoch ) {
				const held = this._held.find(
					( item ) => item.Token === message.Token,
				);

				if ( held ) {
					this.RemoveDynamic( held.Blob );
				}
			}
			return;
		}
		if ( message.Type === "loaded" ) {
			if ( message.Epoch === this.Epoch ) {
				this.Loaded = message.Error === null;
				this.LoadError = message.Error;
				this.Start = message.Start ?? null;
				if ( message.Error !== null ) {
					this.MarkMeshedInternal();
				}
			}
			return;
		}
		if ( message.Type === "meshed" ) {
			if ( message.Epoch === this.Epoch ) {
				this.MarkMeshedInternal();
			}
			return;
		}

		const resolve = this._waiting.get( message.Id );

		this._waiting.delete( message.Id );
		resolve?.( message.Result );
	}

	private AskInternal( query: FSdfQuery ): Promise<FSdfQueryResult> {
		const id = this._nextQuery++;

		return new Promise( ( resolve ) => {
			this._waiting.set( id, resolve );
			this._post( { Type: "query", Id: id, Query: query }, [] );
		} );
	}

	private MarkMeshedInternal(): void {
		this.Meshed = true;
		for ( const resolve of this._whenMeshed.splice( 0 ) ) {
			resolve();
		}
	}

	/** Answers every waiting question with `result` (a scene went away). */
	private AnswerInternal( result: FSdfQueryResult ): void {
		for ( const resolve of this._waiting.values() ) {
			resolve( result );
		}
		this._waiting.clear();
	}
}

/** @deprecated Use CSSdfClient. */
export { CSSdfClient as SdfClient };
