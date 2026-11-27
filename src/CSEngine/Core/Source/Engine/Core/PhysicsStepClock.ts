// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/**
 * Raw physics keeps stepping during loading; the game's step count does not.
 */
export class CSPhysicsStepClock {
	private _epoch = 0;

	private _offset = 0;

	private _firstLogical = 0;

	public Reset(): void {
		this._epoch = 0;
		this._offset = 0;
		this._firstLogical = 0;
	}

	/** Called for a snapshot actually applied to the running game's history. */
	public Observe(
		epoch: number,
		rawStep: number,
		logicalStep: number,
	): void {
		const offset = rawStep - logicalStep;

		if ( epoch !== this._epoch || offset !== this._offset ) {
			this._firstLogical = logicalStep;
		}
		this._epoch = epoch;
		this._offset = offset;
	}

	/** Unknown/legacy epochs cannot authorize a direct snapshot time. */
	public ToRaw( epoch: number, logicalStep: number ): number | null {
		return epoch > 0 && this._epoch === epoch
			&& logicalStep >= this._firstLogical
			? logicalStep + this._offset : null;
	}
}

/** @deprecated Use CSPhysicsStepClock. */
export { CSPhysicsStepClock as PhysicsStepClock };
