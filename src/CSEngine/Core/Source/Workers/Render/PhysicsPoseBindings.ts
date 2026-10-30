// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { PhysicsBindingStride } from "../Protocol/RenderGameLogicProtocol";

// A slot's entity, version, epoch, first raw/logical step, enabled flag.
const Stride = PhysicsBindingStride - 1;

/**
 * The logic's ordered authorizations, independent of direct snapshot arrival.
 */
export class PhysicsPoseBindings {
	private _data = new Float64Array( 64 * Stride );

	public Update( records: Float64Array, count: number ): void {
		for ( let i = 0; i < count; i++ ) {
			const from = i * PhysicsBindingStride;
			const slot = records[from]!;
			const at = slot * Stride;

			if ( at + Stride > this._data.length ) {
				const grown = new Float64Array(
					Math.max( at + Stride, this._data.length * 2 ),
				);

				grown.set( this._data );
				this._data = grown;
			}
			for ( let k = 0; k < Stride; k++ ) {
				this._data[at + k] = records[from + 1 + k]!;
			}
		}
	}

	public EntityId( slot: number ): number | undefined {
		return this._data[slot * Stride];
	}

	public IsConfirmed( slot: number ): boolean {
		const at = slot * Stride;
		const data = this._data;

		return data[at + 5] === 1 && data[at + 1]! > 0
			&& data[at + 2]! > 0 && data[at + 3]! >= 0
			&& data[at + 4]! >= 0;
	}

	/**
	 * Binding and lower bounds only; the caller still checks both endpoints.
	 */
	public CanSample(
		slot: number, entityId: number, version: number, epoch: number,
		logicalStep: number, rawStep: number,
	): boolean {
		const at = slot * Stride;
		const data = this._data;

		return this.IsConfirmed( slot ) && data[at] === entityId
			&& data[at + 1] === version && data[at + 2] === epoch
			&& rawStep >= data[at + 3]! && logicalStep >= data[at + 4]!;
	}

	public Clear(): void {
		this._data.fill( 0 );
	}
}
