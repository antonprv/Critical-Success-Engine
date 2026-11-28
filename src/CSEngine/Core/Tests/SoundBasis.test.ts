// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import { CSAudioService } from "../Source/Engine/Services/AudioService";
import { ESoundAction } from "../Source/Workers/Common/CommonEnums";

class Port {
	public readonly sent: unknown[] = [];

	public postMessage( message: unknown ): void {
		this.sent.push( message );
	}
}

function Played( position: FVec3 ): unknown {
	const port = new Port();
	const audio = new CSAudioService( port as unknown as MessagePort );

	audio.PlaySound( "blip", position );
	return port.sent[0];
}

function At( position: [number, number, number] ): unknown {
	return {
		action: ESoundAction.PlaySound,
		soundId: "blip",
		position,
	};
}

it(
	"places a Blender sound in the legacy panner frame",
	() => {
		// Web Audio's listener looks down -Z with +Y up. The tuples below
		// are that frame, written out beside the call.
		expect( Played( FVec3.Forward() ) ).toEqual( At( [0, 0, -1] ) );
		expect( Played( new FVec3( 0, -1, 0 ) ) ).toEqual( At( [0, 0, 1] ) );
		expect( Played( FVec3.Up() ) ).toEqual( At( [0, 1, 0] ) );
		expect( Played( new FVec3( 0, 0, -1 ) ) ).toEqual( At( [0, -1, 0] ) );
		expect( Played( FVec3.Right() ) ).toEqual( At( [1, 0, 0] ) );
		expect( Played( new FVec3( -1, 0, 0 ) ) ).toEqual( At( [-1, 0, 0] ) );
		expect( Played( FVec3.Zero() ) ).toEqual( At( [0, 0, 0] ) );
	},
);
