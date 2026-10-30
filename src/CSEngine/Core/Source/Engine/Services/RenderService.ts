// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { Task } from "@cse/task";

import { RendOpType } from "../../Workers/Common/CommonEnums";
import type {
	CameraPose,
	GameLogicToRenderMessage,
	MeshDescriptor,
} from "../../Workers/Protocol/RenderGameLogicProtocol";
import {
	TRANSFORM_STRIDE,
	type FlatTransform,
} from "../../Workers/Protocol/TransformProtocol";
import { SyncTracker } from "../Core/SyncTracker";
import type { Vec3Tuple } from "../Math/Vec3";

/**
 * Something that can say where the main camera is at a physics step time
 * (TimeInfo.RenderStep; implemented by CameraComponent).
 */
export interface ICameraSource {
	GetPose( at: number ): CameraPose;
}

export class RenderService {
	private readonly _port: MessagePort;

	private readonly _sync = new SyncTracker();

	public Ready = false;

	/**
	 * Whichever camera component registered itself last wins; null = render
	 * worker keeps its default pose.
	 */
	public MainCamera: ICameraSource | null = null;

	public constructor( port: MessagePort ) {
		this._port = port;
	}

	private Post(
		message: GameLogicToRenderMessage,
		transfer: Transferable[] = [],
	): void {
		this._port.postMessage( message, transfer );
	}

	public Spawn(
		entityId: number,
		mesh: MeshDescriptor,
		transform: FlatTransform,
		color?: Vec3Tuple,
		slot?: number,
	): void {
		this.Post( {
			operation: RendOpType.SpawnEntity,
			entityId,
			...( slot !== undefined && slot >= 0 ? { slot } : {} ),
			mesh,
			transform,
			...( color ? { color } : {} ),
		} );
	}

	public Remove( entityId: number ): void {
		this.Post( { operation: RendOpType.RemoveEntity, entityId } );
	}

	public SetVisible( entityId: number, visible: boolean ): void {
		this.Post( { operation: RendOpType.SetVisible, entityId, visible } );
	}

	public SetColor( entityId: number, color: Vec3Tuple ): void {
		this.Post( { operation: RendOpType.SetColor, entityId, color } );
	}

	public SetEnvironment( clearColor: Vec3Tuple ): void {
		this.Post( { operation: RendOpType.SetEnvironment, clearColor } );
	}

	public ClearScene(): void {
		this.Post( { operation: RendOpType.ClearScene } );
	}

	public Sync(): Task {
		return this._sync.Begin(
			( token ) => this.Post( { operation: RendOpType.Sync, token } ),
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
		camera: CameraPose | null,
		sdfDynamic: Float32Array | null = null,
		renderStep = 0,
		physicsEpoch?: number,
		physicsRenderStep?: number,
	): void {
		const transfer: Transferable[] = buffer.byteLength > 0 ? [buffer] : [];

		if ( buffer.byteLength > 0 ) {
			WriteCamera(
				new Float64Array( buffer ),
				entityCount * TRANSFORM_STRIDE,
				camera,
			);
		}

		if ( sdfDynamic ) {
			transfer.push( sdfDynamic.buffer );
		}
		const message: GameLogicToRenderMessage = {
			operation: RendOpType.Frame,
			frameId,
			renderStep,
			entityCount,
			buffer,
			sdfDynamic,
		};

		if ( physicsEpoch !== undefined && physicsRenderStep !== undefined ) {
			message.physicsEpoch = physicsEpoch;
			message.physicsRenderStep = physicsRenderStep;
		}
		this.Post( message, transfer );
	}
}

/** A frame with nothing in it (loading): one buffer, never transferred. */
export const EmptyFrame = new ArrayBuffer( 0 );

/** The camera into a frame's buffer at `at` (CAMERA_STRIDE doubles). */
function WriteCamera(
	frame: Float64Array,
	at: number,
	camera: CameraPose | null,
): void {
	frame[at] = camera ? 1 : 0;
	if ( camera ) {
		for ( let k = 0; k < 7; k++ ) {
			frame[at + 1 + k] = camera.transform[k]!;
		}
		frame[at + 8] = camera.fov;
	}
}
