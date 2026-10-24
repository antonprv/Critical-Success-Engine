// Generated from a .contract file by the engine (Contracts/Compile.ts).
// Do not edit: it is rewritten whenever the .contract file changes.

import { Vec3 } from "@cse/core/Engine/Math/Vec3";
import { Quat } from "@cse/core/Engine/Math/Quat";
import { type SlotReader, type SlotWriter } from "@cse/scripting";

/** A side of the game. */
export const enum Team {
	Red = 0,
	/** The other side. */
	Blue = 5,
}

/** Where something is. */
export interface Place {
	At: Vec3;
	Facing: Quat;
	Name: string | null;
}

/** How a Place crosses to C#: its fields in order. */
export const PlaceWire = {
	Write: ( w: SlotWriter, value: Place ): void => {
		w.Vec3( value.At );
		w.Quat( value.Facing );
		if ( w.Present( value.Name ) ) {
			w.String( value.Name! );
		}
	},
	Read: ( r: SlotReader ): Place => ( {
		At: new Vec3( r.Number(), r.Number(), r.Number() ),
		Facing: new Quat( r.Number(), r.Number(), r.Number(), r.Number() ),
		Name: ( r.Bool() ? r.String() : null ),
	} ),
};
