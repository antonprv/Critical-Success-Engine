// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CsScene } from "@cse/render";
import type { SdfToRender } from "../Engine/SdfProtocol";
import type { SdfVolumeData } from "../Render/SdfVolumeTexture";
import { CsSdfMeshLayer, type CsSdfMeshLayerOptions } from "./CsSdfMeshLayer";

/**
 * The render worker's end of the SDF worker's port, on CSRender: the chunks
 * it sends, drawn as the mesh tier (in the sun's cascaded shadows, as every
 * mesh of the scene, where the scene asks for them), and the volume it
 * samples, kept whole. A scene's "begin" drops
 * the old scene's chunks; chunks of an older scene still on their way are
 * ignored.
 */
export interface CsSdfReceiverOptions extends CsSdfMeshLayerOptions {
	/** Shadows where a scene asks for them (false: never). Default true. */
	Shadows?: boolean;
	/** Texels along a side of the sun's shadow maps. Default 1024. */
	ShadowMapSize?: number;
}

export class CsSdfRenderReceiver {
	private _layer: CsSdfMeshLayer;

	/** The whole volume as last sent (parts come in slices). */
	private _volume: SdfVolumeData | null = null;

	/** Whether the current scene has an SDF world. */
	private _world = false;

	/** The current scene's dynamic edits, as last sent. */
	private _dynamic: Float32Array | null = null;

	private _epoch = 0;

	public constructor(
		private readonly _scene: CsScene,
		private readonly _options: CsSdfReceiverOptions = {},
	) {
		this._layer = new CsSdfMeshLayer( _scene.Scene, null, _options );
	}

	public get Layer(): CsSdfMeshLayer {
		return this._layer;
	}

	/** The current scene's volume, whole (null: none yet). */
	public get Volume(): SdfVolumeData | null {
		return this._volume;
	}

	/** The current scene's dynamic edits (null: none sent). */
	public get Dynamic(): Float32Array | null {
		return this._dynamic;
	}

	/** Takes a message; true if something to draw changed. */
	public Handle( message: SdfToRender ): boolean {
		if ( message.Type === "begin" ) {
			this._epoch = message.Epoch;
			this._world = message.Settings !== null;
			this._volume = null;
			this._dynamic = null;
			this._layer.Dispose();
			this._layer = new CsSdfMeshLayer(
				this._scene.Scene,
				null,
				this._options,
			);
			// the sun's shadows over the world and the meshes, if asked
			this._scene.Lights.SetShadows(
				message.Settings?.Shadows && ( this._options.Shadows ?? true )
					? { MapSize: this._options.ShadowMapSize ?? 1024 }
					: null,
			);
			return true;
		}
		if ( message.Epoch !== this._epoch ) {
			return false;
		}
		if ( message.Type === "volume" ) {
			return this.TakeVolume( message.Volume );
		}
		this._layer.Apply( {
			Built: message.Built,
			Removed: message.Removed,
			Remaining: 0,
		} );
		return true;
	}

	/**
	 * The game's dynamic edits (SdfDynamicEdits.Packed); false without an
	 * SDF world to apply them to.
	 */
	public SetDynamic( packed: Float32Array ): boolean {
		if ( !this._world ) {
			return false;
		}
		this._dynamic = packed;
		return true;
	}

	public Dispose(): void {
		this._layer.Dispose();
		this._volume = null;
	}

	/** A volume, or the slices of it that changed, into the whole one. */
	private TakeVolume( part: SdfVolumeData ): boolean {
		const [ nx, ny, nz ] = part.Resolution;
		const first = part.First ?? 0;
		const last = first + part.Data.length / ( nx * ny * 4 ) - 1;
		const volume = this._volume;

		if ( volume
			&& volume.Resolution.every(
				( n, i ) => n === part.Resolution[i],
			) ) {
			volume.Data.set( part.Data, first * nx * ny * 4 );
			return true;
		}
		if ( first !== 0 || last !== nz - 1 ) {
			// a part of a volume not had: wait for a whole one
			return false;
		}
		this._volume = { ...part, Data: part.Data.slice(), First: 0 };
		return true;
	}
}
