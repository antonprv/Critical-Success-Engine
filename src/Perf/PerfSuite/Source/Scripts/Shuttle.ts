// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Component } from "@cse/core/Engine/Core/Component";

/**
 * Drives its entity back and forth along X at a constant speed, turning round
 * at once at each end: an abrupt kinematic move through the physics load.
 */
export class CShuttle extends Component {
	/** Metres per second. */
	public Speed = 18;

	/** How far either side of where it started it goes. */
	public Reach = 9;

	private _start: number | null = null;

	private _offset = 0;

	private _direction = 1;

	public override Update( dt: number ): void {
		this._start ??= this.Transform.Position.X;
		this._offset += this._direction * this.Speed * dt;
		if ( Math.abs( this._offset ) > this.Reach ) {
			this._offset = Math.sign( this._offset ) * this.Reach;
			this._direction = -this._direction;
		}
		this.Transform.Position.X = this._start + this._offset;
	}
}

/** @deprecated Use CShuttle. */
export { CShuttle as Shuttle };
