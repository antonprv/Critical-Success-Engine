// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSTask } from "@cse/task";
import { CSSyncTracker } from "../Core/SyncTracker";

/** Tracks worker acknowledgments and gates snapshots during world resets. */
export class CSPhysicsWorldSync {
	private readonly _tracker = new CSSyncTracker();

	private _resets = 0;

	public constructor( private readonly _send: ( token: number ) => void ) {
	}

	public get AwaitingReset(): boolean {
		return this._resets > 0;
	}

	public Begin(): CSTask {
		return this._tracker.Begin( this._send );
	}

	public async BeginReset(): Promise<void> {
		this._resets++;
		try {
			await this.Begin();
		} finally {
			this._resets--;
		}
	}

	public Acknowledge( token: number ): void {
		this._tracker.Acknowledge( token );
	}
}

/** @deprecated Use CSPhysicsWorldSync. */
export { CSPhysicsWorldSync as PhysicsWorldSync };
