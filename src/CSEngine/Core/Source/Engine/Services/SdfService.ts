// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	CurveEdits,
	SegmentEdit,
	ReorientDynamicPoses,
	CSSdfClient,
	type CSSdfEditList,
	type FFromSdfWorker,
	type FSdfDistanceResult,
	type FSdfDynamicEdit,
	type CSSdfDynamicEdits,
	type FSdfDynamicInit,
	type FSdfEdit,
	type FSdfEditInit,
	type FSdfHit,
	type FSdfCurveInit,
	type FSdfSplatInit,
	type FSdfAppliedState,
} from "@cse/sdf";
import { CSTask } from "@cse/task";
import type { FVec3Tuple } from "../Math/Vec3";
import {
	ReorientSdfParams,
	ToWorkerEdit,
	ToWorkerSdfScene,
	type FSdfSceneSource,
} from "../Scenes/SdfSceneCoordinates";
import {
	BlenderToLegacyVector,
	LegacyToBlenderRotation,
	LegacyToBlenderVector,
	WriteBlenderPose,
} from "../Math/WorldBasis";

type FSdfEditGeometry = Pick<FSdfEdit, "Shape" | "Params" | "Position" | "Rotation">;

function WorkerChanges<T extends Partial<FSdfEditGeometry>>(
	edit: FSdfEditGeometry, changes: T,
) {
	const shape = changes.Shape ?? edit.Shape;
	const params = changes.Params ?? ( shape !== edit.Shape
		? ReorientSdfParams( edit.Shape, edit.Params ) : undefined );

	return ToWorkerEdit( {
		...changes, Shape: shape, ...( params && { Params: params } ),
	} );
}

function NativeSnapshot<T extends FSdfEditGeometry>( edit: T | undefined ): T
	| undefined {
	return edit && {
		...edit,
		Position: LegacyToBlenderVector( edit.Position ),
		Rotation: LegacyToBlenderRotation( edit.Rotation ),
		Params: ReorientSdfParams( edit.Shape, edit.Params ),
	};
}

/**
 * The scene's SDF world, as scripts see it (`this.Engine.Sdf`): edits made in
 * play - a hole dug, a tunnel that moves - and questions about the world.
 * The world itself lives in the SDF worker; here are only the recent edits
 * (the oldest fold into the world's base by themselves), so an edit's id is
 * known at once and nothing heavy runs on the scripts' thread. Questions
 * are answered a frame later. Without an SDF worker (or without SDF in the
 * scene) edits are kept but go nowhere, and questions answer null.
 */
export class CSSdfService {
	private readonly _client: CSSdfClient;

	/** How far ahead of the camera the world is meshed (the scene says). */
	private _focusAhead = 0;

	/** Where the scene's world is meshed first (while it loads). */
	private _start: FVec3Tuple = [ 0, 0, 0 ];

	public constructor( private readonly _port: MessagePort | null ) {
		this._client = new CSSdfClient(
			( message, transfer ) => _port?.postMessage( message, transfer ),
		);
		if ( _port ) {
			_port.onmessage = ( e: MessageEvent<FFromSdfWorker> ) => (
				this._client.Handle( e.data )
			);
		}
	}

	public SetFramePaused(
		paused: boolean,
		request?: { Token: number; Ready: () => void; },
	): void {
		if ( this._port ) {
			this._client.SetPaused( paused, request );
		} else {
			request?.Ready();
		}
	}

	/** The recent edits (the scene's own are baked into its base). */
	public get Edits(): CSSdfEditList {
		return this._client.Edits;
	}

	/**
	 * The dynamic edits now (drawn by the GPU, felt by the physics if flagged).
	 */
	public get Dynamic(): CSSdfDynamicEdits {
		return this._client.Dynamic;
	}

	/** Whether the current scene's SDF world is ready. */
	public get Loaded(): boolean {
		return this._client.Loaded;
	}

	/** Why the current scene's SDF world failed to load, if it did. */
	public get LoadError(): string | null {
		return this._client.LoadError;
	}

	/** Adds an edit (its id is set already). */
	public Add( init: FSdfEditInit ): FSdfEdit {
		return this._client.Add( init );
	}

	/** Add a permanent Blender-space edit and return its ID. */
	public AddNative( init: FSdfEditInit ): number {
		return this._client.Add( ToWorkerEdit( init ) ).Id;
	}

	/** A detached Blender-space snapshot while the edit is still retained. */
	public GetNative( id: number ): FSdfEdit | undefined {
		return NativeSnapshot( this.Edits.Get( id ) );
	}

	/**
	 * Apply a partial change in Blender axes, retaining omitted native sizes.
	 */
	public UpdateNative(
		id: number, changes: Partial<Omit<FSdfEdit, "Id">>,
	): boolean {
		const edit = this.Edits.Get( id );

		if ( !edit ) {
			return false;
		}
		return this._client.Update( id, WorkerChanges( edit, changes ) );
	}

	/** Changes an edit; false if it is gone (removed or folded). */
	public Update(
		id: number,
		changes: Partial<Omit<FSdfEdit, "Id">>,
	): boolean {
		return this._client.Update( id, changes );
	}

	public Remove( id: number ): boolean {
		return this._client.Remove( id );
	}

	/**
	 * A splat sticks where it landed: paint, mud, snow (see FSdfSplatInit). It
	 * is an edit like any other - flattened against the surface, merged into
	 * it if the layers allow - so splats pile up; the SdfSplat component
	 * throws them.
	 */
	public Splat( splat: FSdfSplatInit ): FSdfEdit {
		return this._client.Splat( splat );
	}

	/** Place a splat using a Blender world hit and return its permanent ID. */
	public SplatNative( splat: FSdfSplatInit ): number {
		return this.Splat( {
			...splat, Position: BlenderToLegacyVector( splat.Position ),
			...( splat.Normal
				&& { Normal: BlenderToLegacyVector( splat.Normal ) } ),
		} ).Id;
	}

	public HoldImpactById( blob: number, id: number ): boolean {
		const edit = this.Edits.Get( id );

		return !!edit && this.HoldImpact( blob, edit );
	}

	/** Keeps a detached projectile visual until the render queue applies it. */
	public HoldImpact( blob: number, edit: FSdfEdit ): boolean {
		return this._port !== null && this._client.HoldImpact( blob, edit );
	}

	/**
	 * A tube along a curve (FSdfCurveInit: points, a radius at each): its
	 * pieces as edits, in order - a worm, a root, a cable, a tunnel with Op
	 * Subtract.
	 */
	public AddCurve( curve: FSdfCurveInit ): FSdfEdit[] {
		return CurveEdits( curve ).map( ( edit ) => this.Add( edit ) );
	}

	public AddCurveNative( curve: FSdfCurveInit ): number[] {
		return this.AddCurve( {
			...curve, Points: curve.Points.map( BlenderToLegacyVector ),
		} ).map( edit => edit.Id );
	}

	public AddSegmentNative(
		a: FVec3Tuple, b: FVec3Tuple, ra: number, rb: number,
		options: Omit<FSdfCurveInit, "Points" | "Radii"> = {},
	): number {
		return this.Add( SegmentEdit(
			BlenderToLegacyVector( a ), BlenderToLegacyVector( b ), ra, rb,
			options,
		) ).Id;
	}

	/**
	 * Adds a dynamic edit: something that moves or comes and goes every
	 * frame (a hole following a tunnel gun, a pulsing crater). It is never
	 * written anywhere - no edit list, no save - the renderer draws it on
	 * top of the world, so moving it costs the GPU a little and nothing
	 * else. With ESdfDynamicFlags.Physics the physics feels it too: the SDF
	 * worker remeshes the chunks it reaches for the physics alone, a few
	 * times a second. Raycasts and distances don't see it. At most
	 * MAX_DYNAMIC_EDITS at once.
	 */
	public AddDynamic( init: FSdfDynamicInit ): FSdfDynamicEdit {
		return this._client.AddDynamic( init );
	}

	public AddDynamicNative( init: FSdfDynamicInit ): number {
		return this._client.AddDynamic( ToWorkerEdit( init ) ).Id;
	}

	public GetDynamicNative( id: number ): FSdfDynamicEdit | undefined {
		return NativeSnapshot( this.Dynamic.Get( id ) );
	}

	public UpdateDynamicNative(
		id: number, changes: Partial<Omit<FSdfDynamicEdit, "Id">>,
	): boolean {
		const edit = this.Dynamic.Get( id );

		if ( !edit ) {
			return false;
		}
		return this._client.UpdateDynamic( id, WorkerChanges( edit, changes ) );
	}

	/** Changes a dynamic edit; false if it is gone. */
	public UpdateDynamic(
		id: number,
		changes: Partial<Omit<FSdfDynamicEdit, "Id">>,
	): boolean {
		return this._client.UpdateDynamic( id, changes );
	}

	public RemoveDynamic( id: number ): boolean {
		return this._client.RemoveDynamic( id );
	}

	/**
	 * The dynamic edits for the renderer in Blender world axes, if they changed
	 * since the last frame (else null).
	 */
	public TakeDynamic(
		epoch?: number, step?: number | null,
	): Float32Array | null {
		const packed = epoch === undefined ? this._client.TakeDynamic()
			: this._client.TakeDynamicAt( epoch, step ?? null );

		if ( packed ) {
			ReorientDynamicPoses( packed, "blender" );
		}
		return packed;
	}

	/**
	 * Installed collider state, before the running game's clock is advanced.
	 */
	public ApplyPhysicsState(
		step: number, epoch: number, state: FSdfAppliedState | null,
	): void {
		this._client.RecordPhysicsState( step, epoch, state );
	}

	/** Blender world ray and hit vectors; null if nowhere within `tMax`. */
	public Raycast(
		origin: FVec3Tuple,
		dir: FVec3Tuple,
		tMax = 1000,
	): CSTask<FSdfHit | null> {
		return this.RaycastLegacy(
			BlenderToLegacyVector( origin ), BlenderToLegacyVector( dir ), tMax,
		).then( ( hit ) => hit === null ? null : {
			...hit,
			Position: LegacyToBlenderVector( hit.Position ),
			Normal: LegacyToBlenderVector( hit.Normal ),
		} );
	}

	/** Explicit version-1 descriptor-space query and result. */
	public RaycastLegacy(
		origin: FVec3Tuple,
		dir: FVec3Tuple,
		tMax = 1000,
	): CSTask<FSdfHit | null> {
		return this._port
			? CSTask.From( this._client.Raycast( origin, dir, tMax ) )
			: CSTask.FromResult<FSdfHit | null>( null );
	}

	/** The world's distance and material at a Blender world point. */
	public Distance( point: FVec3Tuple ): CSTask<FSdfDistanceResult | null> {
		return this.DistanceLegacy( BlenderToLegacyVector( point ) );
	}

	/** Explicit version-1 descriptor-space distance query. */
	public DistanceLegacy(
		point: FVec3Tuple,
	): CSTask<FSdfDistanceResult | null> {
		return this._port
			? CSTask.From( this._client.Distance( point ) )
			: CSTask.FromResult<FSdfDistanceResult | null>( null );
	}

	/** A scene loads: its SDF world (null: none). The edits start empty. */
	public Load( source: FSdfSceneSource | null ): void {
		const scene = source === null ? null : ToWorkerSdfScene( source );

		this.bHasWorld = scene !== null;
		this._focusAhead = scene?.FocusAhead ?? 0;
		this._start = scene?.Start ?? [ 0, 0, 0 ];
		this._client.Load( scene );
	}

	/**
	 * Completes once the area around the scene's start has been meshed (at
	 * once without an SDF worker or SDF in the scene, or if it failed to
	 * load): what the scene's entities wait for, so nothing falls through
	 * ground that isn't there yet.
	 */
	public WhenMeshed(): CSTask {
		return this._port
			? CSTask.From( this._client.WhenMeshed() )
			: CSTask.CompletedTask;
	}

	/** Once per frame while the scene loads: meshes around its start. */
	public TickLoading(): void {
		if ( this.bHasWorld ) {
			this._client.Tick( [ ...this._start ] );
		}
	}

	/**
	 * Once per frame: the edits made since, and where to mesh - the camera,
	 * or the point the scene's FocusAhead in front of it (the camera looks
	 * along local +Y in Blender axes). Pass "legacy" for an older camera pose.
	 */
	public Tick(
		pose: ArrayLike<number>,
		basis: "blender" | "legacy" = "blender",
	): void {
		// a scene without an SDF world: nothing to tell its worker
		if ( !this.bHasWorld ) {
			return;
		}
		if ( basis === "legacy" ) {
			WriteBlenderPose( pose, 0, this._nativeCamera, 0 );
			pose = this._nativeCamera;
		}
		// Rotate the local +Y offset and send the resulting point in worker
		// axes.
		const qx = pose[3]!,
			qy = pose[4]!,
			qz = pose[5]!,
			qw = pose[6]!;
		const vy = this._focusAhead;
		const tx = -2 * qz * vy,
			tz = 2 * qx * vy;
		const focus = this._focus;

		focus[0] = pose[0]! + ( qw * tx + qy * tz );
		focus[1] = pose[2]! + ( qw * tz - qy * tx );
		const y = pose[1]! + vy + ( qz * tx - qx * tz );

		focus[2] = y === 0 ? 0 : -y;
		this._client.Tick( focus );
	}

	private readonly _nativeCamera = new Float64Array( 7 );

	// the camera's focus, written again each frame (the tick copies it)
	private readonly _focus: [ number, number, number ] = [ 0, 0, 0 ];

	/** The scene has an SDF world. */
	private bHasWorld = false;
}

/** @deprecated Use CSSdfService. */
export { CSSdfService as SdfService };
