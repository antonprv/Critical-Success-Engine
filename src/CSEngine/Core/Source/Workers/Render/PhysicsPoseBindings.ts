// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { PhysicsBindingStride } from "../Protocol/RenderGameLogicProtocol";

// A slot's entity, version, epoch, first raw/logical step, enabled flag.
const Stride = PhysicsBindingStride - 1;

/**
 * The logic's ordered authorizations, independent of direct snapshot arrival.
 */
export class CSPhysicsPoseBindings {
	private _data = new Float64Array( 64 * Stride );

	private _slots = new Int32Array( 64 );

	/** Dense-list position + 1; zero means not confirmed. */
	private _positions = new Uint32Array( 64 );

	private _count = 0;

	public get Slots(): Int32Array {
		return this._slots;
	}

	public get Records(): Float64Array {
		return this._data;
	}

	public get Count(): number {
		return this._count;
	}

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
				const capacity = grown.length / Stride;
				const slots = new Int32Array( capacity );
				const positions = new Uint32Array( capacity );

				slots.set( this._slots );
				positions.set( this._positions );
				this._slots = slots;
				this._positions = positions;
			}
			for ( let k = 0; k < Stride; k++ ) {
				this._data[at + k] = records[from + 1 + k]!;
			}
			const position = this._positions[slot]!;

			if ( this.IsConfirmed( slot ) ) {
				if ( position === 0 ) {
					this._slots[this._count] = slot;
					this._positions[slot] = ++this._count;
				}
			} else if ( position > 0 ) {
				const moved = this._slots[--this._count]!;

				this._slots[position - 1] = moved;
				this._positions[moved] = position;
				this._positions[slot] = 0;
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
		this._positions.fill( 0 );
		this._count = 0;
	}
}

/** @deprecated Use CSPhysicsPoseBindings. */
export { CSPhysicsPoseBindings as PhysicsPoseBindings };
