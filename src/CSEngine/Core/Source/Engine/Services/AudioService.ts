// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ESoundAction } from "../../Workers/Common/CommonEnums";
import type {
	FGameLogicToAudioMessage,
} from "../../Workers/Protocol/GameLogicAudioProtocol";
import type { FVec3 } from "../Math/Vec3";
import { BlenderToLegacyVector } from "../Math/WorldBasis";

export class CSAudioService {
	private readonly _port: MessagePort;

	public constructor( port: MessagePort ) {
		this._port = port;
	}

	/**
	 * `position` is a Blender world point (`Transform.Position`). The panner
	 * uses the legacy frame (+Y up, -Z forward), matching the Web Audio
	 * listener. The tuple is converted once, here.
	 */
	public PlaySound( soundId: string, position?: FVec3 ): void {
		const message: FGameLogicToAudioMessage = position
			? {
				action: ESoundAction.PlaySound,
				soundId,
				position: BlenderToLegacyVector( position.ToTuple() ),
			}
			: { action: ESoundAction.PlaySound, soundId };
		this._port.postMessage( message );
	}
}

/** @deprecated Use CSAudioService. */
export { CSAudioService as AudioService };
