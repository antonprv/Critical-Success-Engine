// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSTask } from "@cse/task";

import {
	ERendMesh, ERendOpType, ERenderMsg,
} from "../../Workers/Common/CommonEnums";
import {
	PhysicsBindingStride,
	type FCameraPose,
	type FGameLogicToRenderMessage,
	type FMeshDescriptor,
	type FProbeLightingSource,
	type FRenderToGameLogicMessage,
} from "../../Workers/Protocol/RenderGameLogicProtocol";
import { CSBufferPool } from "../../Workers/Common/BufferPool";
import {
	TRANSFORM_STRIDE,
	type FFlatTransform,
} from "../../Workers/Protocol/TransformProtocol";
import { CSSyncTracker } from "../Core/SyncTracker";
import type { FVec3Tuple } from "../Math/Vec3";
import { WriteBlenderPose, WriteLegacyPose } from "../Math/WorldBasis";
import { LegacyRenderMesh } from "./RenderMeshBasis";
import type { FPhysicsRenderBinding } from "./PhysicsService";

const EmptyBindings = new Float64Array( 0 );

type TModelCollisionResult = Extract<
	FRenderToGameLogicMessage, { type: ERenderMsg.ModelCollision; }
>["result"];

/**
 * Something that can say where the main camera is at a physics step time
 * (TimeInfo.RenderStep; implemented by CameraComponent).
 */
export interface ICameraSource {
	/** Native poses set basis="blender"; untagged custom poses remain Y-up. */
	GetPose( at: number ): FCameraPose;
}

export class CSRenderService {
	private readonly _port: MessagePort;

	private readonly _sync = new CSSyncTracker();

	private _modelCollisionToken = 0;

	private readonly _modelCollision = new Map<
		number, ( result: TModelCollisionResult ) => void
	>();

	public LoadModelCollisionPoints(
		mesh: Extract<FMeshDescriptor, { shape: ERendMesh.Gltf; }>,
	): Promise<number[]> {
		const root = new URL( mesh.rootUrl, this._assetBase ?? location.href );
		const url = new URL( mesh.sceneFilename, root ).href;
		const token = ++this._modelCollisionToken;

		return new Promise( ( resolve, reject ) => {
			const timer = setTimeout( () => this.AcknowledgeModelCollision(
				token, { error: "Model collision geometry request timed out." },
			), 30_000 );
			this._modelCollision.set( token, result => {
				clearTimeout( timer );
				if ( "error" in result ) {
					reject( new Error( result.error ) );
				} else {
					resolve( result.points );
				}
			} );
			try {
				this.PostInternal( {
					operation: ERendOpType.LoadModelCollision, token, url,
				} );
			} catch ( error ) {
				this.AcknowledgeModelCollision( token, { error: String( error ) } );
			}
		} );
	}

	public AcknowledgeModelCollision(
		token: number, result: TModelCollisionResult,
	): void {
		const complete = this._modelCollision.get( token );

		this._modelCollision.delete( token );
		complete?.( result );
	}

	private readonly _bindingPool = new CSBufferPool( 3, 1024 );

	private _bindings = EmptyBindings;

	private _bindingCount = 0;

	/** Cold deltas only, sent in the next frame, never one message per body. */
	public QueuePhysicsBinding(
		entityId: number, binding: Readonly<FPhysicsRenderBinding>,
		enabled: boolean,
	): void {
		const at = this._bindingCount * PhysicsBindingStride;

		if ( at + PhysicsBindingStride > this._bindings.length ) {
			const grown = new Float64Array( this._bindingPool.Take(
				( at + PhysicsBindingStride ) * 8,
			) );

			grown.set( this._bindings );
			this._bindingPool.Return( this._bindings.buffer );
			this._bindings = grown;
		}
		const data = this._bindings;

		data[at] = binding.Slot;
		data[at + 1] = entityId;
		data[at + 2] = binding.Version;
		data[at + 3] = binding.Epoch;
		data[at + 4] = binding.FirstRawStep;
		data[at + 5] = binding.FirstLogicalStep;
		data[at + 6] = enabled ? 1 : 0;
		this._bindingCount++;
	}

	public ReturnPhysicsBindingBuffers(
		buffers: readonly ArrayBuffer[],
	): void {
		this._bindingPool.ReturnAll( buffers );
	}

	public Ready = false;

	/**
	 * Whichever camera component registered itself last wins; null = render
	 * worker keeps its default pose.
	 */
	public MainCamera: ICameraSource | null = null;

	public constructor( port: MessagePort, private readonly _assetBase?: string ) {
		this._port = port;
	}

	private AssetMeshInternal( mesh: FMeshDescriptor ): FMeshDescriptor {
		if ( this._assetBase && mesh.shape === ERendMesh.Triangles && mesh.lightmap ) {
			return { ...mesh, lightmap: { ...mesh.lightmap,
				manifestUrl: new URL( mesh.lightmap.manifestUrl, this._assetBase ).href,
			} };
		}
		return this._assetBase && mesh.shape === ERendMesh.Gltf
			? { ...mesh, rootUrl: new URL( mesh.rootUrl, this._assetBase ).href }
			: mesh;
	}

	private PostInternal(
		message: FGameLogicToRenderMessage,
		transfer: Transferable[] = [],
	): void {
		this._port.postMessage( message, transfer );
	}

	/** Native Blender pose and geometry; capsule/cylinder local Z. */
	public Spawn(
		entityId: number,
		mesh: FMeshDescriptor,
		transform: FFlatTransform,
		color?: FVec3Tuple,
		slot?: number,
	): void {
		const pose: FFlatTransform = [...transform];
		this.PostInternal( {
			operation: ERendOpType.SpawnEntity,
			entityId,
			...( slot !== undefined && slot >= 0 ? { slot } : {} ),
			mesh: this.AssetMeshInternal( LegacyRenderMesh( mesh ) ),
			transform: pose,
			basis: "blender",
			...( color ? { color } : {} ),
		} );
	}

	/** Explicit version-1 pose and geometry adapter. */
	public SpawnLegacy(
		entityId: number,
		mesh: FMeshDescriptor,
		transform: FFlatTransform,
		color?: FVec3Tuple,
		slot?: number,
	): void {
		const pose: FFlatTransform = [...transform];
		WriteBlenderPose( transform, 0, pose, 0 );
		this.PostInternal( {
			operation: ERendOpType.SpawnEntity,
			entityId,
			...( slot !== undefined && slot >= 0 ? { slot } : {} ),
			mesh: this.AssetMeshInternal( mesh ),
			transform: pose,
			basis: "blender",
			...( color ? { color } : {} ),
		} );
	}

	public Remove( entityId: number ): void {
		this.PostInternal( { operation: ERendOpType.RemoveEntity, entityId } );
	}

	public SetVisible( entityId: number, visible: boolean ): void {
		this.PostInternal( { operation: ERendOpType.SetVisible, entityId, visible } );
	}

	public SetColor( entityId: number, color: FVec3Tuple ): void {
		this.PostInternal( { operation: ERendOpType.SetColor, entityId, color } );
	}

	public SetEnvironment( clearColor: FVec3Tuple, probeLighting?: FProbeLightingSource ): void {
		this.PostInternal( { operation: ERendOpType.SetEnvironment, clearColor, ...( probeLighting && { probeLighting } ) } );
	}

	public ClearScene(): void {
		this._bindingPool.Return( this._bindings.buffer );
		this._bindings = EmptyBindings;
		this._bindingCount = 0;
		this.PostInternal( { operation: ERendOpType.ClearScene } );
	}

	public Sync( shaders = false ): CSTask {
		return this._sync.Begin(
			( token ) => this.PostInternal( {
				operation: ERendOpType.Sync,
				token,
				...shaders ? { shaders: true } : {},
			} ),
		);
	}

	public AcknowledgeSync( token: number ): void {
		this._sync.Acknowledge( token );
	}

	/**
	 * Answers a frame request: every renderable's pose plus the camera, with
	 * the buffer transferred (zero copy); an empty one is not (it may be
	 * shared, see EmptyFrame). The camera goes into the buffer after the
	 * poses (CAMERA_STRIDE doubles; the buffer has room for them): an empty
	 * buffer has none.
	 */
	public PostFrame(
		frameId: number,
		entityCount: number,
		buffer: ArrayBuffer,
		camera: FCameraPose | null,
		sdfDynamic: Float32Array | null = null,
		renderStep = 0,
		physicsEpoch?: number,
		physicsRenderStep?: number,
		loading = false,
		basis?: "blender",
	): void {
		const transfer: Transferable[] = buffer.byteLength > 0 ? [buffer] : [];

		if ( buffer.byteLength > 0 ) {
			WriteCamera(
				new Float64Array( buffer ),
				entityCount * TRANSFORM_STRIDE,
				camera,
				basis,
			);
		}

		if ( sdfDynamic ) {
			transfer.push( sdfDynamic.buffer );
		}
		const message: FGameLogicToRenderMessage = {
			operation: ERendOpType.Frame,
			frameId,
			renderStep,
			entityCount,
			buffer,
			sdfDynamic,
			...( basis ? { basis } : {} ),
		};

		if ( loading ) {
			message.loading = true;
		}

		if ( physicsEpoch !== undefined && physicsRenderStep !== undefined ) {
			message.physicsEpoch = physicsEpoch;
			message.physicsRenderStep = physicsRenderStep;
		}
		if ( this._bindingCount > 0 ) {
			message.physicsBindings = {
				buffer: this._bindings.buffer, count: this._bindingCount,
			};
			transfer.push( this._bindings.buffer );
			this._bindings = EmptyBindings;
			this._bindingCount = 0;
		}
		this.PostInternal( message, transfer );
	}
}

/** A frame with nothing in it (loading): one buffer, never transferred. */
export const EmptyFrame = new ArrayBuffer( 0 );

/** The camera into a frame's buffer at `at` (CAMERA_STRIDE doubles). */
function WriteCamera(
	frame: Float64Array,
	at: number,
	camera: FCameraPose | null,
	basis?: "blender",
): void {
	frame[at] = camera ? 1 : 0;
	if ( camera ) {
		if ( basis === "blender" && camera.basis !== "blender" ) {
			WriteBlenderPose( camera.transform, 0, frame, at + 1 );
		} else if ( basis !== "blender" && camera.basis === "blender" ) {
			WriteLegacyPose( camera.transform, 0, frame, at + 1 );
		} else {
			frame.set( camera.transform, at + 1 );
		}
		frame[at + 8] = camera.fov;
	}
}

/** @deprecated Use CSRenderService. */
export { CSRenderService as RenderService };
