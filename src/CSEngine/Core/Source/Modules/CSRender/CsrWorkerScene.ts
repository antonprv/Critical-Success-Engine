// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	BackendChoiceOf,
	CsRenderer,
	CsScene,
	type CsRendererOptions,
	type CsShape,
} from "@cse/render";
import { FMath } from "@cse/fastmath";
import { PerfSamples } from "../../Engine/Diagnostics/PerfProbe";
import { Logger } from "../../Logging/Logger";
import { RendMesh, type RenderMsg } from "../../Workers/Common/CommonEnums";
import type {
	CameraPose,
	MeshDescriptor,
} from "../../Workers/Protocol/RenderGameLogicProtocol";
import type {
	MainToRenderMessage,
} from "../../Workers/Protocol/RenderProtocol";
import {
	TRANSFORM_STRIDE,
	type FlatTransform,
} from "../../Workers/Protocol/TransformProtocol";
import type {
	WorkerRegistry,
	WorkerScene,
} from "../../Workers/Render/WorkerRender";

type Tuple3 = [number, number, number];
type Init = Extract<MainToRenderMessage, { type: RenderMsg.Init; }>;

/** Uncapped: frames the GPU may still be running when the next is drawn. */
const MaxFramesInFlight = 4;

/** Uncapped: how long the loop asks the GPU again at once before it sleeps. */
const GpuSpinMs = 0.3;

/**
 * The render worker's scene on CSRender (?renderer=csr): the same loop as the
 * Babylon one (RenderScene) - at the display's rate, or uncapped: only when
 * there is something new, with at most four frames on the GPU.
 */
export class CsrWorkerScene implements WorkerScene {
	public readonly Perf = new PerfSamples();

	/** The scene: a new entity is drawn plain until its shader is compiled. */
	public readonly Csr: CsScene = new CsScene( {
		Compile: ( mesh ) => this._renderer.Compile( mesh, this.Csr ),
	} );

	private _uncapped = false;

	private _dirty = true;

	private _busySince = 0;

	private _sleeping = false;

	/** Uncapped: runs the loop again (set by Uncap). */
	private _kick!: () => void;

	public constructor(
		private readonly _renderer: CsRenderer,
		private readonly _canvas: OffscreenCanvas,
		private readonly _frame: ( run: () => void ) => void = ( run ) => {
			self.requestAnimationFrame( run );
		},
	) {
	}

	/** Starts CSRender on the worker's canvas, as the page asked. */
	public static async Create(
		message: Init,
		options: CsRendererOptions = {},
	): Promise<CsrWorkerScene> {
		const renderer = await CsRenderer.Create( message.canvas, {
			Backend: BackendChoiceOf( message.gpu ?? null ),
			Antialias: message.antialias === "msaa",
			Gl1Hide: message.gl1Bare ? "all" : [],
			...options,
		} );
		const scene = new CsrWorkerScene( renderer, message.canvas );

		scene.Resize( message.width, message.height, message.devicePixelRatio );
		return scene;
	}

	public get GpuInfo(): Record<string, unknown> {
		return {
			renderer: `CSRender (${ this._renderer.Backend })`,
			width: this._canvas.width,
			height: this._canvas.height,
		};
	}

	public Resize( width: number, height: number, ratio: number ): void {
		this._renderer.Resize( width, height, ratio );
		this.Csr.SetAspect( width / FMath.Max( 1, height ) );
		this.Wake();
	}

	public SetClearColor( r: number, g: number, b: number ): void {
		this.Csr.SetClearColor( r, g, b );
	}

	public PoseCamera( pose: CameraPose ): void {
		this.Csr.PoseCamera( pose.transform, pose.fov );
	}

	/** Draws as fast as the GPU takes it, only when there is something new. */
	public Uncap(): void {
		const channel = new MessageChannel();

		channel.port1.onmessage = () => this.Tick();
		this._kick = () => channel.port2.postMessage( null );
		this._uncapped = true;
	}

	public Wake(): void {
		this._dirty = true;
		if ( this._sleeping ) {
			this._sleeping = false;
			this._kick();
		}
	}

	/** What brings a new game state (set by RunRenderLoop). */
	private _before!: () => boolean | void;

	private _times = new Float64Array( 2 );

	private _fresh = false;

	public RunRenderLoop( beforeRender: () => boolean | void ): void {
		this._before = beforeRender;
		if ( this._uncapped ) {
			this._kick();
			return;
		}
		const Loop = (): void => {
			this.Tick();
			this._frame( Loop );
		};

		this._frame( Loop );
	}

	/** One turn of the loop: the new game state, then a frame if it's time. */
	private Tick(): void {
		if ( this._before() === true ) {
			this._dirty = true;
			this._fresh = true;
		}
		if ( this._uncapped ) {
			if ( !this._dirty ) {
				this._sleeping = true; // until Wake
				return;
			}
			if ( this._renderer.GpuBusy( MaxFramesInFlight ) ) {
				this._busySince ||= performance.now();
				// a quick look again at first, then sleeps of a millisecond
				if ( performance.now() - this._busySince > GpuSpinMs ) {
					setTimeout( () => this._kick(), 1 );
				} else {
					this._kick();
				}
				return;
			}
			this._busySince = 0;
		}
		this.Draw();
		if ( this._uncapped ) {
			this._kick();
		}
	}

	private Draw(): void {
		this._dirty = false;
		const start = this.Perf.Begin();

		if ( this._times[0]! > 0 ) {
			this.Perf.Add( "frame", start - this._times[0]! );
		}
		this._times[0] = start;
		this._renderer.Render( this.Csr );
		this.Perf.End( "render", start );
		if ( this._fresh ) {
			if ( this._times[1]! > 0 ) {
				this.Perf.Add( "fresh", start - this._times[1]! );
			}
			this._times[1] = start;
			this._fresh = false;
		}
		const { Draws, Triangles } = this._renderer.Info;

		this.Perf.Add( "draws", Draws );
		this.Perf.Add( "triangles", Triangles );
	}
}

/** The engine's entities in a CsScene: the primitives (models: next). */
export class CsrRegistry implements WorkerRegistry {
	public OnGltfLoaded?: ( entityId: number ) => void;

	private readonly _unsupported = new Set<RendMesh>();

	public constructor( private readonly _scene: CsScene ) {
	}

	public Spawn(
		id: number,
		mesh: MeshDescriptor,
		transform: FlatTransform,
		color?: Tuple3,
	): void {
		const shape = CsrRegistry.Shape( mesh );

		if ( !shape ) {
			if ( !this._unsupported.has( mesh.shape ) ) {
				this._unsupported.add( mesh.shape );
				Logger.LogWarning(
					`[CSRender] mesh kind ${ mesh.shape } is not drawn yet `
						+ "(primitives only)",
				);
			}
			return;
		}
		this._scene.Spawn( id, shape, transform, color );
	}

	public Remove( id: number ): void {
		this._scene.Remove( id );
	}

	public SetVisible( id: number, visible: boolean ): void {
		this._scene.SetVisible( id, visible );
	}

	public SetColor( id: number, color: Tuple3 ): void {
		this._scene.SetColor( id, color );
	}

	public Clear(): void {
		this._scene.Clear();
	}

	public ApplyTransformBatch( buffer: ArrayBuffer, count: number ): void {
		const view = new Float64Array( buffer );

		for ( let entity = 0; entity < count; entity++ ) {
			const base = entity * TRANSFORM_STRIDE;

			this._scene.SetPose( view[base]!, [
				view[base + 1]!, view[base + 2]!, view[base + 3]!,
				view[base + 4]!, view[base + 5]!, view[base + 6]!,
				view[base + 7]!,
			] );
		}
	}

	/** The CSRender shape of an engine mesh, or null (not drawn yet). */
	public static Shape( mesh: MeshDescriptor ): CsShape | null {
		switch ( mesh.shape ) {
			case RendMesh.Box:
				return { Kind: "Box", Size: mesh.size };
			case RendMesh.Sphere:
				return { Kind: "Sphere", Diameter: mesh.diameter };
			case RendMesh.Capsule:
				return {
					Kind: "Capsule",
					Radius: mesh.radius,
					Height: mesh.height,
				};
			case RendMesh.Cylinder:
				return {
					Kind: "Cylinder",
					Diameter: mesh.diameter,
					Height: mesh.height,
				};
			default:
				return null;
		}
	}
}
