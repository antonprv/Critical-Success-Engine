// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CComponent } from "../Core/Component";
import { FQuat } from "../Math/Quat";
import type { CSUiService } from "../Services/UiService";

/** Static text lines on the HUD. */
export class CHudText extends CComponent {
	public Lines: string[] = [];

	public override OnUIUpdate( ui: CSUiService ): void {
		// the keys made once, the lines written when one changed
		for ( let i = 0; i < this.Lines.length; i++ ) {
			const line = this.Lines[i]!;

			if ( this._shown[i] !== line ) {
				this._shown[i] = line;
				ui.SetHud(
					this._keys[i] ??= `hint.${ this.Entity.Id }.${ i }`,
					line,
				);
			}
		}
	}

	private readonly _shown: string[] = [];

	private readonly _keys: string[] = [];
}

/**
 * Spins an entity around Z (script-driven transform, no physics) - the simplest
 * possible Update example.
 */
export class CSpinner extends CComponent {
	public RadiansPerSecond = 1;

	// this frame's turn, kept: an Update that makes nothing has nothing for
	// the garbage collector (whose pauses are the frames that stutter)
	private readonly _turn = new FQuat();

	public override Update( dt: number ): void {
		this.Transform.Rotation.Premultiply(
			this._turn.SetAxisAngle( 0, 0, 1, this.RadiansPerSecond * dt ),
		);
	}
}

/** @deprecated Use the C-prefixed component names. */
export {
	CHudText as HudText,
	CSpinner as Spinner,
};
