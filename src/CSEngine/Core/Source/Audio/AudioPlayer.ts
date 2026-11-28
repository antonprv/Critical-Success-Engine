// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSLogger } from "../Logging/Logger";
import { ESoundAction, ESoundType } from "../Workers/Common/CommonEnums";
import type { FAudioToMainMessage } from "../Workers/Protocol/AudioProtocol";

/**
 * The game's single AudioContext. AudioWorker resolves sounds; here they are
 * only copied into an AudioBuffer, or decoded once per sound id when the worker
 * could not decode them.
 */
export class CSAudioPlayer {
	private readonly _context: AudioContext;

	private readonly _decodedCache = new Map<string, AudioBuffer>();

	private _paused = false;

	private _unlocked = false;

	private _pauseEpoch = 0;

	public constructor( audioWorker: Worker ) {
		this._context = new AudioContext();
		audioWorker.onmessage = ( event: MessageEvent<FAudioToMainMessage> ) => (
			this.OnMessageInternal( event.data )
		);
	}

	/**
	 * Call from a real user gesture (see CSDomInputBridge) - browsers refuse to
	 * start a suspended AudioContext otherwise.
	 */
	public Resume(): void {
		this._unlocked = true;
		if ( !this._paused ) {
			this.UpdateContextInternal( this._context.resume() );
		}
	}

	public SetFramePaused( paused: boolean ): void {
		if ( this._paused === paused ) {
			return;
		}
		this._paused = paused;
		if ( paused ) {
			this._pauseEpoch++;
			this.UpdateContextInternal( this._context.suspend() );
		} else if ( this._unlocked ) {
			this.UpdateContextInternal( this._context.resume() );
		}
	}

	private UpdateContextInternal( transition: Promise<void> ): void {
		void transition.catch( ( error ) => CSLogger.LogException(
			error, "[AudioPlayer] failed to change playback state",
		) );
	}

	private OnMessageInternal( message: FAudioToMainMessage ): void {
		if ( this._paused || message.action !== ESoundAction.PlaySound ) {
			return;
		}

		if ( message.sound.kind === ESoundType.Pcm ) {
			this.PlayPcmInternal( message.sound, message.position );
		}
		else {
			this.PlayEncodedInternal(
				message.soundId,
				message.sound.data,
				message.position,
			);
		}
	}

	private PlayPcmInternal(
		sound: { sampleRate: number; channels: Float32Array[]; },
		position?: [number, number, number],
	): void {
		const length = sound.channels[0]?.length ?? 0;
		const buffer = this._context.createBuffer(
			sound.channels.length,
			length,
			sound.sampleRate,
		);
		// Channels arrive via postMessage transfer, so they are always backed
		// by a plain ArrayBuffer (never a SharedArrayBuffer).
		sound.channels.forEach(
			( channel, index ) => buffer.copyToChannel(
				channel as Float32Array<ArrayBuffer>,
				index,
			),
		);
		this.StartInternal( buffer, position );
	}

	private PlayEncodedInternal(
		soundId: string,
		data: ArrayBuffer,
		position?: [number, number, number],
	): void {
		const cached = this._decodedCache.get( soundId );

		if ( cached ) {
			this.StartInternal( cached, position );
			return;
		}

		const pauseEpoch = this._pauseEpoch;

		this._context
			.decodeAudioData( data )
			.then( ( decoded ) => {
				this._decodedCache.set( soundId, decoded );
				if ( pauseEpoch === this._pauseEpoch ) {
					this.StartInternal( decoded, position );
				}
			} )
			.catch(
				( error ) => CSLogger.LogException(
					error,
					`[AudioPlayer] failed to decode "${ soundId }"`,
				),
			);
	}

	private StartInternal(
		buffer: AudioBuffer,
		position?: [number, number, number],
	): void {
		const source = this._context.createBufferSource();
		source.buffer = buffer;

		if ( position ) {
			const panner = this._context.createPanner();
			panner.positionX.value = position[0];
			panner.positionY.value = position[1];
			panner.positionZ.value = position[2];
			source.connect( panner ).connect( this._context.destination );
		} else {
			source.connect( this._context.destination );
		}

		source.start();
	}
}

// Keep the constructor name exposed through existing runtime objects.
Object.defineProperty( CSAudioPlayer, "name", { value: "AudioPlayer" } );

/** @deprecated Use CSAudioPlayer. */
export { CSAudioPlayer as AudioPlayer };
